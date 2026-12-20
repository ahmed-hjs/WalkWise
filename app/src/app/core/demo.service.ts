import { Injectable, signal } from '@angular/core';
import type { Mode } from './weather.service';

/**
 * Menu Démo (présentation) : météo imposée aux prochaines heures.
 * « Réelle » = prévisions Open-Meteo ; les autres simulent une situation pour montrer chaque cas d'usage.
 * Ce choix s'applique partout : carte, écran Météo et calcul des itinéraires.
 */
export type DemoMeteo = 'reelle' | 'normale' | 'pluie' | 'chaude';

export interface MeteoSimulee { temp: number; feels: number; uv: number; rain: number; wind: number; cloud: number }

export const METEO_SIMULEE: Record<Exclude<DemoMeteo, 'reelle'>, MeteoSimulee> = {
  normale: { temp: 24, feels: 24, uv: 5, rain: 0, wind: 10, cloud: 10 },
  pluie: { temp: 14, feels: 12, uv: 1, rain: 90, wind: 25, cloud: 100 },
  chaude: { temp: 40, feels: 43, uv: 10, rain: 0, wind: 8, cloud: 0 },
};

/** Seuils du passage automatique en mode Pluie / Canicule avec la vraie météo. */
export const SEUIL_PLUIE = 60; // % de probabilité de pluie à l'heure de départ
export const SEUIL_CHALEUR = 35; // °C (température ou ressenti)

/** Mode de calcul des itinéraires déduit de la météo à l'heure de départ. */
export function modeDepuisMeteo(w: { rain: number; temp: number; feels: number; live?: boolean; sim?: boolean }): Mode {
  if (w.live === false && !w.sim) return 'normal'; // météo indisponible : calcul normal
  if (w.rain >= SEUIL_PLUIE) return 'pluie';
  if (Math.max(w.temp, w.feels) >= SEUIL_CHALEUR) return 'canicule';
  return 'normal';
}

@Injectable({ providedIn: 'root' })
export class DemoService {
  readonly meteo = signal<DemoMeteo>('reelle');
}
