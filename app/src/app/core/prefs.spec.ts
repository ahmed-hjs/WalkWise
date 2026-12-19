import { describe, expect, it } from 'vitest';
import { PREFS_DEFAUT, lirePrefs, vitesseMs } from './prefs.service';

describe('lirePrefs', () => {
  it('rien de stocké : valeurs par défaut', () => {
    expect(lirePrefs(null)).toEqual(PREFS_DEFAUT);
  });

  it('reprend les anciennes préférences (sans allure)', () => {
    expect(lirePrefs('{"shadePriority":false,"rainAlerts":true}')).toEqual({
      shadePriority: false, rainAlerts: true, allure: 'normale',
    });
  });

  it('ignore les valeurs invalides et le JSON abîmé', () => {
    expect(lirePrefs('{"shadePriority":"oui","allure":"sprint"}')).toEqual(PREFS_DEFAUT);
    expect(lirePrefs('{pas du json')).toEqual(PREFS_DEFAUT);
  });

  it('lit l’allure', () => {
    expect(lirePrefs('{"allure":"lente"}').allure).toBe('lente');
  });
});

describe('vitesseMs', () => {
  it('convertit les km/h en m/s', () => {
    expect(vitesseMs('normale')).toBeCloseTo(1.36, 2);
    expect(vitesseMs('lente')).toBeLessThan(vitesseMs('normale'));
    expect(vitesseMs('rapide')).toBeGreaterThan(vitesseMs('normale'));
  });
});
