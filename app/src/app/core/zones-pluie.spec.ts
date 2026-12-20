import { describe, expect, it } from 'vitest';
import { validerZonePluie } from './zones-pluie.service';

const z = (o: object = {}) => ({ nom: 'Flaques · entrée ouest', lat: 36.8902, lng: 10.1815, rayon: 20, ...o });

describe('validerZonePluie', () => {
  it('zone correcte', () => expect(validerZonePluie(z())).toBeNull());
  it('nom obligatoire et limité à 80 caractères', () => {
    expect(validerZonePluie(z({ nom: '  ' }))).toMatch(/nom/i);
    expect(validerZonePluie(z({ nom: 'x'.repeat(81) }))).toMatch(/trop long/);
  });
  it('rayon entre 5 et 200 m (comme les règles Firestore)', () => {
    expect(validerZonePluie(z({ rayon: 4 }))).toMatch(/Rayon/);
    expect(validerZonePluie(z({ rayon: 201 }))).toMatch(/Rayon/);
    expect(validerZonePluie(z({ rayon: 200 }))).toBeNull();
  });
  it('position invalide refusée', () => expect(validerZonePluie(z({ lng: Number.NaN }))).toMatch(/Position/));
});
