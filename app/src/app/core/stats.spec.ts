import { describe, expect, it } from 'vitest';
import { calculerStats, estNouveau } from './stats.service';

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
