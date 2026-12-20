import { Injectable, computed, signal } from '@angular/core';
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

/**
 * Moment imposé : « Jour » = l'app se croit à 11 h 30 (le curseur couvre 11 h 30 - 21 h 30, coucher du soleil compris),
 * « Nuit » = à 21 h. L'horloge continue d'avancer à partir de là. Permet de tourner la vidéo à n'importe quelle heure.
 */
export type DemoMoment = 'reel' | 'jour' | 'nuit';
export const HEURE_MOMENT: Record<Exclude<DemoMoment, 'reel'>, number> = { jour: 11.5, nuit: 21 };

/** Décalage (ms) à ajouter à l'heure réelle pour être à `heure` (heures décimales) aujourd'hui. */
export function decalagePour(heure: number, maintenant: Date): number {
  const cible = new Date(maintenant);
  cible.setHours(Math.floor(heure), Math.round((heure % 1) * 60), 0, 0);
  return cible.getTime() - maintenant.getTime();
}

@Injectable({ providedIn: 'root' })
export class DemoService {
  readonly meteo = signal<DemoMeteo>('reelle');
  readonly moment = signal<DemoMoment>('reel');
  private readonly decalage = signal(0);
  /** Une simulation est active (pour le libellé du bouton Démo). */
  readonly actif = computed(() => this.meteo() !== 'reelle' || this.moment() !== 'reel');

  setMoment(m: DemoMoment) {
    this.moment.set(m);
    this.decalage.set(m === 'reel' ? 0 : decalagePour(HEURE_MOMENT[m], new Date()));
  }

  /** Heure « actuelle » de l'app : l'heure réelle, ou celle imposée par le menu Démo. Lit un signal. */
  maintenant(): Date {
    return new Date(Date.now() + this.decalage());
  }
}
