import { describe, expect, it } from 'vitest';
import { ALERTE_ID_BASE, planifierAlertes } from './alertes-pluie';

// Lundi 21 décembre 2026, 10 h (heure de l'appareil)
const LUNDI_10H = new Date(2026, 11, 21, 10, 0);
const prev = (jours: [string, number | null, number | null][]) => ({
  time: jours.map((j) => j[0]),
  precipitation_probability_max: jours.map((j) => j[1]),
  precipitation_sum: jours.map((j) => j[2]),
});

describe('planifierAlertes', () => {
  it('jour de pluie : notification la veille à 18 h', () => {
    const a = planifierAlertes(prev([['2026-12-21', 0, 0], ['2026-12-22', 80, 6.4]]), LUNDI_10H);
    expect(a).toHaveLength(1);
    expect(a[0].at).toEqual(new Date(2026, 11, 21, 18, 0));
    expect(a[0].titre).toContain('mardi');
    expect(a[0].texte).toContain('80 %');
    expect(a[0].texte).toContain('6,4 mm');
  });

  it('pas d’alerte sous les seuils (moins de 50 % et moins de 1 mm)', () => {
    expect(planifierAlertes(prev([['2026-12-22', 40, 0.5]]), LUNDI_10H)).toEqual([]);
  });

  it('une forte quantité suffit, même avec une probabilité faible ou absente', () => {
    expect(planifierAlertes(prev([['2026-12-22', null, 3]]), LUNDI_10H)).toHaveLength(1);
  });

  it('moment déjà passé : rien (pluie aujourd’hui, ou demain après 18 h)', () => {
    expect(planifierAlertes(prev([['2026-12-21', 90, 10]]), LUNDI_10H)).toEqual([]);
    expect(planifierAlertes(prev([['2026-12-22', 90, 10]]), new Date(2026, 11, 21, 18, 30))).toEqual([]);
  });

  it('identifiants distincts dans la plage réservée', () => {
    const a = planifierAlertes(prev([['2026-12-21', 0, 0], ['2026-12-22', 90, 5], ['2026-12-23', 90, 5]]), LUNDI_10H);
    expect(a.map((x) => x.id)).toEqual([ALERTE_ID_BASE + 1, ALERTE_ID_BASE + 2]);
  });

  it('prévisions vides ou mal formées : aucune alerte', () => {
    expect(planifierAlertes({ time: [], precipitation_probability_max: [], precipitation_sum: [] }, LUNDI_10H)).toEqual([]);
    expect(planifierAlertes(prev([['22/12/2026', 90, 5]]), LUNDI_10H)).toEqual([]);
  });
});
