import { describe, expect, it } from 'vitest';
import { jourLocal, restaurerMeteo } from './weather.service';

const h = (n: number) => Array.from({ length: n }, (_, i) => i);
const cache = (jour: string) => ({
  jour, savedAt: 0,
  hourly: { temp: h(48), feels: h(48), uv: h(48), rain: h(48), wind: h(48), cloud: h(48) },
});

describe('restaurerMeteo (mode hors ligne)', () => {
  it('reçue aujourd’hui : telle quelle', () => {
    const r = restaurerMeteo(cache('2026-12-21'), new Date(2026, 11, 21, 15));
    expect(r?.temp[0]).toBe(0);
    expect(r?.temp).toHaveLength(48);
  });

  it('reçue hier : décalée de 24 h (index 0 = aujourd’hui 00 h)', () => {
    const r = restaurerMeteo(cache('2026-12-20'), new Date(2026, 11, 21, 9));
    expect(r?.temp[0]).toBe(24);
    expect(r?.rain).toHaveLength(24);
  });

  it('plus ancienne, vide ou absente : rien', () => {
    expect(restaurerMeteo(cache('2026-12-19'), new Date(2026, 11, 21))).toBeNull();
    expect(restaurerMeteo(null, new Date())).toBeNull();
    expect(restaurerMeteo({ jour: '2026-12-21', savedAt: 0, hourly: { temp: [], feels: [], uv: [], rain: [], wind: [], cloud: [] } }, new Date(2026, 11, 21))).toBeNull();
  });

  it('jourLocal', () => {
    expect(jourLocal(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});
