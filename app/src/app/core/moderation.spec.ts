import { describe, expect, it } from 'vitest';
import { contestes, estConteste } from './report.service';

const ts = (ms: number) => ({ toMillis: () => ms }) as never;
const NOW = 1_800_000_000_000;
const s = (id: string, conf: number, inf: number, extra: object = {}) =>
  ({ id, confirmations: conf, infirmations: inf, expiresAt: ts(NOW + 3_600_000), createdAt: ts(NOW - 1000), ...extra });

describe('estConteste', () => {
  it('au moins un « Infirmer » et au moins autant que de « Confirmer »', () => {
    expect(estConteste(s('a', 0, 1), NOW)).toBe(true);
    expect(estConteste(s('a', 2, 2), NOW)).toBe(true);
    expect(estConteste(s('a', 3, 2), NOW)).toBe(false);
    expect(estConteste(s('a', 0, 0), NOW)).toBe(false);
  });

  it('inclut les signalements retirés (3 « Infirmer »), exclut les expirés', () => {
    expect(estConteste(s('a', 0, 3), NOW)).toBe(true);
    expect(estConteste(s('a', 0, 3, { expiresAt: ts(NOW - 1) }), NOW)).toBe(false);
  });

  it('compteurs absents : pas contesté', () => {
    expect(estConteste({ expiresAt: ts(NOW + 1) }, NOW)).toBe(false);
  });
});

describe('contestes', () => {
  it('les plus contestés d’abord, puis les plus récents', () => {
    const l = contestes([
      s('peu', 0, 1, { createdAt: ts(NOW - 10) }),
      s('beaucoup', 1, 3),
      s('recent', 0, 1, { createdAt: ts(NOW - 1) }),
      s('ok', 5, 1),
    ], NOW);
    expect(l.map((x) => x.id)).toEqual(['beaucoup', 'recent', 'peu']);
  });
});
