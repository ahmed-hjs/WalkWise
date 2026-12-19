import { describe, expect, it } from 'vitest';
import { calculerStats, estNouveau, filtrerMesSignalements, statutSignalement, versMesSignalements } from './stats.service';

const ts = (ms: number) => ({ toMillis: () => ms }) as never;
const NOW = 1_800_000_000_000;

describe('calculerStats', () => {
  it('nouveau compte : tout à zéro', () => {
    expect(calculerStats([], [], NOW)).toEqual({
      publies: 0, actifs: 0, confirmationsRecues: 0, confirmationsDonnees: 0, infirmationsDonnees: 0,
    });
  });

  it('compte les signalements actifs, expirés et les confirmations reçues', () => {
    const s = calculerStats(
      [
        { expiresAt: ts(NOW + 60_000), confirmations: 2 },
        { expiresAt: ts(NOW - 60_000), confirmations: 1 },
        { expiresAt: ts(NOW + 1), confirmations: undefined },
      ],
      [],
      NOW,
    );
    expect(s.publies).toBe(3);
    expect(s.actifs).toBe(2);
    expect(s.confirmationsRecues).toBe(3);
  });

  it('sépare confirmations et infirmations données', () => {
    const s = calculerStats([], [{ value: 'confirm' }, { value: 'infirm' }, { value: 'confirm' }], NOW);
    expect(s.confirmationsDonnees).toBe(2);
    expect(s.infirmationsDonnees).toBe(1);
  });

  it('estNouveau : vrai seulement sans signalement ni vote', () => {
    expect(estNouveau(calculerStats([], [], NOW))).toBe(true);
    expect(estNouveau(calculerStats([], [{ value: 'infirm' }], NOW))).toBe(false);
    expect(estNouveau(calculerStats([{ expiresAt: ts(NOW - 1), confirmations: 0 }], [], NOW))).toBe(false);
  });

  it('ignore un compteur négatif (donnée corrompue)', () => {
    expect(calculerStats([{ expiresAt: ts(NOW), confirmations: -4 }], [], NOW).confirmationsRecues).toBe(0);
  });
});

describe('Mes signalements', () => {
  const doc = (id: string, created: number, expires: number, extra: object = {}) =>
    ({ id, type: 'boue', lat: 36.9, lng: 10.18, authorId: 'u', createdAt: ts(created), expiresAt: ts(expires), ...extra }) as never;

  it('statut : actif, retiré (3 « Infirmer ») ou expiré', () => {
    expect(statutSignalement({ expiresAt: ts(NOW + 1000), infirmations: 0 }, NOW)).toBe('actif');
    expect(statutSignalement({ expiresAt: ts(NOW + 1000), infirmations: 3 }, NOW)).toBe('retire');
    expect(statutSignalement({ expiresAt: ts(NOW - 1000), infirmations: 3 }, NOW)).toBe('expire');
  });

  it('les plus récents d’abord, avec le verdict de l’IA', () => {
    const l = versMesSignalements([
      doc('a', NOW - 5000, NOW + 1000),
      doc('b', NOW - 1000, NOW - 10, { verif: { statut: 'conforme' }, confirmations: 2 }),
    ], NOW);
    expect(l.map((s) => s.id)).toEqual(['b', 'a']);
    expect(l[0]).toMatchObject({ statut: 'expire', confirmations: 2, verif: { statut: 'conforme' } });
    expect(l[1].statut).toBe('actif');
  });

  it('un signalement retiré ne compte pas comme actif dans les stats', () => {
    expect(calculerStats([{ expiresAt: ts(NOW + 1000), confirmations: 0, infirmations: 3 }], [], NOW).actifs).toBe(0);
  });

  it('filtre : actifs / terminés (expirés et retirés)', () => {
    const l = versMesSignalements([
      doc('a', NOW - 3, NOW + 1000),
      doc('b', NOW - 2, NOW - 1),
      doc('c', NOW - 1, NOW + 1000, { infirmations: 3 }),
    ], NOW);
    expect(filtrerMesSignalements(l, 'tous')).toHaveLength(3);
    expect(filtrerMesSignalements(l, 'actifs').map((s) => s.id)).toEqual(['a']);
    expect(filtrerMesSignalements(l, 'termines').map((s) => s.id)).toEqual(['c', 'b']);
  });
});
