import { describe, expect, it } from 'vitest';
import { normaliserZone, validerZone } from './zones.service';

const z = (o: object = {}) => ({ nom: 'Arcades', rayon: 80, score: 70, lat: 36.8908, lng: 10.1833, ...o });

describe('validerZone', () => {
  it('zone correcte', () => {
    expect(validerZone(z())).toBeNull();
  });

  it('nom obligatoire (espaces seuls refusés) et limité à 80 caractères', () => {
    expect(validerZone(z({ nom: '   ' }))).toMatch(/nom/i);
    expect(validerZone(z({ nom: 'x'.repeat(81) }))).toMatch(/trop long/);
    expect(validerZone(z({ nom: 'x'.repeat(80) }))).toBeNull();
  });

  it('rayon entre 10 et 500 m, score entre 0 et 100 (comme les règles Firestore)', () => {
    expect(validerZone(z({ rayon: 5 }))).toMatch(/Rayon/);
    expect(validerZone(z({ rayon: 501 }))).toMatch(/Rayon/);
    expect(validerZone(z({ score: -1 }))).toMatch(/Score/);
    expect(validerZone(z({ score: 101 }))).toMatch(/Score/);
    expect(validerZone(z({ score: 0, rayon: 500 }))).toBeNull();
  });

  it('position invalide refusée', () => {
    expect(validerZone(z({ lat: Number.NaN }))).toMatch(/Position/);
  });
});

describe('normaliserZone', () => {
  it('arrondit et nettoie', () => {
    expect(normaliserZone(z({ nom: '  Arcades ', rayon: 79.6, score: 70.4, lat: 36.89081234, lng: 10.18333333 }))).toEqual({
      nom: 'Arcades', rayon: 80, score: 70, lat: 36.890812, lng: 10.183333,
    });
  });
});
