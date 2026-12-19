import { Injectable, signal } from '@angular/core';

const KEY = 'ww.prefs';

/** Allure de marche : sert aux durées des itinéraires et à l'heure d'arrivée pendant la navigation. */
export type Allure = 'lente' | 'normale' | 'rapide';

export const ALLURES: Record<Allure, { label: string; kmh: number }> = {
  lente: { label: 'Lente', kmh: 3.6 },
  normale: { label: 'Normale', kmh: 4.9 },
  rapide: { label: 'Rapide', kmh: 5.8 },
};

/** Vitesse en m/s. */
export const vitesseMs = (a: Allure) => ALLURES[a].kmh / 3.6;

export interface Prefs {
  /** Proposer d'abord l'itinéraire le plus ombragé (sinon le plus court). */
  shadePriority: boolean;
  /** Alerte la veille quand de la pluie est prévue. */
  rainAlerts: boolean;
  allure: Allure;
}

export const PREFS_DEFAUT: Prefs = { shadePriority: true, rainAlerts: true, allure: 'normale' };

/** Lecture tolérante du stockage : toute valeur absente ou invalide reprend sa valeur par défaut. */
export function lirePrefs(raw: string | null): Prefs {
  const out = { ...PREFS_DEFAUT };
  if (!raw) return out;
  try {
    const p = JSON.parse(raw) as Partial<Record<keyof Prefs, unknown>>;
    if (typeof p.shadePriority === 'boolean') out.shadePriority = p.shadePriority;
    if (typeof p.rainAlerts === 'boolean') out.rainAlerts = p.rainAlerts;
    if (typeof p.allure === 'string' && p.allure in ALLURES) out.allure = p.allure as Allure;
  } catch { /* JSON abîmé : valeurs par défaut */ }
  return out;
}

/** Préférences de confort (écran Profil). Stockées sur l'appareil : jamais envoyées au serveur. */
@Injectable({ providedIn: 'root' })
export class PrefsService {
  readonly shadePriority = signal(PREFS_DEFAUT.shadePriority);
  readonly rainAlerts = signal(PREFS_DEFAUT.rainAlerts);
  readonly allure = signal<Allure>(PREFS_DEFAUT.allure);

  constructor() {
    let raw: string | null = null;
    try { raw = localStorage.getItem(KEY); } catch { /* stockage indisponible : valeurs par défaut */ }
    const p = lirePrefs(raw);
    this.shadePriority.set(p.shadePriority);
    this.rainAlerts.set(p.rainAlerts);
    this.allure.set(p.allure);
  }

  setShadePriority(v: boolean) { this.shadePriority.set(v); this.save(); }
  setRainAlerts(v: boolean) { this.rainAlerts.set(v); this.save(); }
  setAllure(v: Allure) { this.allure.set(v); this.save(); }

  /** Vitesse de marche choisie, en m/s. */
  vitesse(): number { return vitesseMs(this.allure()); }

  private save() {
    const p: Prefs = { shadePriority: this.shadePriority(), rainAlerts: this.rainAlerts(), allure: this.allure() };
    try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* ignoré */ }
  }
}
