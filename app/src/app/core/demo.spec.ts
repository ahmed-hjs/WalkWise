import { describe, expect, it } from 'vitest';
import { METEO_SIMULEE, modeDepuisMeteo } from './demo.service';

describe('modeDepuisMeteo (météo réelle -> mode du calcul d’itinéraire)', () => {
  const w = (o: object) => ({ rain: 0, temp: 22, feels: 22, live: true, ...o });
  it('pluie probable (≥ 60 %) : mode Pluie', () => {
    expect(modeDepuisMeteo(w({ rain: 60 }))).toBe('pluie');
    expect(modeDepuisMeteo(w({ rain: 59 }))).toBe('normal');
  });
  it('forte chaleur (≥ 35 °C, température ou ressenti) : mode Canicule', () => {
    expect(modeDepuisMeteo(w({ temp: 35 }))).toBe('canicule');
    expect(modeDepuisMeteo(w({ temp: 33, feels: 36 }))).toBe('canicule');
  });
  it('la pluie l’emporte sur la chaleur', () => {
    expect(modeDepuisMeteo(w({ rain: 80, temp: 38 }))).toBe('pluie');
  });
  it('météo indisponible : calcul normal', () => {
    expect(modeDepuisMeteo({ rain: 0, temp: 0, feels: 0, live: false, sim: false })).toBe('normal');
  });
  it('les météos simulées de la démo donnent bien chacune leur mode', () => {
    expect(modeDepuisMeteo({ ...METEO_SIMULEE.pluie, sim: true })).toBe('pluie');
    expect(modeDepuisMeteo({ ...METEO_SIMULEE.chaude, sim: true })).toBe('canicule');
    expect(modeDepuisMeteo({ ...METEO_SIMULEE.normale, sim: true })).toBe('normal');
  });
});
