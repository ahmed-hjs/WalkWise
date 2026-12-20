import { describe, expect, it } from 'vitest';
import { METEO_SIMULEE, decalagePour, modeDepuisMeteo } from './demo.service';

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

describe('decalagePour (moment imposé par le menu Démo)', () => {
  it('à 20 h 46, « Jour » ramène l’horloge à 11 h 30 le même jour', () => {
    const now = new Date(2026, 11, 20, 20, 46);
    const t = new Date(now.getTime() + decalagePour(11.5, now));
    expect([t.getDate(), t.getHours(), t.getMinutes()]).toEqual([20, 11, 30]);
  });
  it('« Nuit » à 21 h, même en pleine matinée', () => {
    const now = new Date(2026, 11, 21, 9, 5);
    const t = new Date(now.getTime() + decalagePour(21, now));
    expect([t.getDate(), t.getHours(), t.getMinutes()]).toEqual([21, 21, 0]);
  });
});
