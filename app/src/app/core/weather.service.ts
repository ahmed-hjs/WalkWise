import { Injectable, signal, inject } from '@angular/core';
import { DemoService, METEO_SIMULEE } from './demo.service';
import * as SunCalc from 'suncalc';

import type { IconName } from './icons';
import { WALKWISE } from './walkwise.config';

export type Mode = 'normal' | 'pluie' | 'canicule';
export interface Wx {
  temp: number; feels: number; uv: number; rain: number; wind: number;
  /** Couverture nuageuse, 0-100 % : par ciel couvert, l'ombre compte moins. */
  cloud: number;
  /** Soleil sous l'horizon à cette heure (SunCalc) : pas de « Ensoleillé » ni de UV la nuit. */
  night: boolean;
  live: boolean; sim: boolean;
}
export interface RainAlert { tomorrow: boolean; hour: number; prob: number; }

interface Hourly { temp: number[]; feels: number[]; uv: number[]; rain: number[]; wind: number[]; cloud: number[]; }

const EMPTY: Wx = { temp: 0, feels: 0, uv: 0, rain: 0, wind: 0, cloud: 0, night: false, live: false, sim: false };

const CACHE_KEY = 'ww.meteo';
/** Dernière météo reçue, gardée sur l'appareil pour le mode hors ligne. */
export interface MeteoCache { jour: string; savedAt: number; hourly: Hourly; }

/** 'AAAA-MM-JJ' de la date locale. */
export function jourLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Remet la météo gardée à l'heure d'aujourd'hui : les tableaux commencent à 00 h du jour où ils ont été reçus ;
 * reçus hier, on décale de 24 h (il reste les prévisions de la journée). Plus vieux : inutilisable.
 */
export function restaurerMeteo(c: MeteoCache | null, maintenant: Date): Hourly | null {
  if (!c?.hourly?.temp?.length || !c.jour) return null;
  const [y, m, d] = c.jour.split('-').map(Number);
  const jours = Math.round((new Date(maintenant.getFullYear(), maintenant.getMonth(), maintenant.getDate()).getTime()
    - new Date(y, m - 1, d).getTime()) / 86_400_000);
  if (!(jours === 0 || jours === 1)) return null;
  const k = jours * 24;
  const h = c.hourly;
  return {
    temp: h.temp.slice(k), feels: h.feels.slice(k), uv: h.uv.slice(k),
    rain: h.rain.slice(k), wind: h.wind.slice(k), cloud: h.cloud.slice(k),
  };
}

/** Météo Open-Meteo (gratuite, sans clé) + presets de simulation « Pluie » / « Canicule » du prototype. */
@Injectable({ providedIn: 'root' })
export class WeatherService {
  private readonly demo = inject(DemoService);
  private hourly = signal<Hourly | null>(null);
  private loading = false;
  private loadedAt = 0;
  /** Heure de réception de la météo affichée quand elle vient de la copie locale (hors ligne), sinon null. */
  readonly depuisCache = signal<number | null>(null);

  constructor() {
    // Au démarrage, en attendant le réseau (ou sans réseau) : la dernière météo reçue
    this.restaurer();
  }

  private restaurer(): boolean {
    let c: MeteoCache | null = null;
    try { c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); } catch { c = null; }
    const h = restaurerMeteo(c, new Date());
    if (!h || !c) return false;
    this.hourly.set(h);
    this.depuisCache.set(c.savedAt);
    return true;
  }

  /** Charge 2 jours de prévisions heure par heure (index 0 = aujourd'hui 00 h). Recharge après 30 min. */
  async load() {
    if (this.loading) return;
    if (this.hourly() && Date.now() - this.loadedAt < 30 * 60 * 1000) return;
    this.loading = true;
    const { lat, lng } = WALKWISE.pilotZone.center;
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
      '&hourly=temperature_2m,apparent_temperature,uv_index,precipitation_probability,wind_speed_10m,cloud_cover' +
      '&timezone=auto&forecast_days=2';
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      const d = (await res.json()) as {
        hourly: {
          temperature_2m: number[]; apparent_temperature: number[]; uv_index: number[];
          precipitation_probability: number[]; wind_speed_10m: number[]; cloud_cover?: number[];
        };
      };
      const h: Hourly = {
        temp: d.hourly.temperature_2m,
        feels: d.hourly.apparent_temperature,
        uv: d.hourly.uv_index,
        rain: d.hourly.precipitation_probability,
        wind: d.hourly.wind_speed_10m,
        cloud: d.hourly.cloud_cover ?? [],
      };
      this.hourly.set(h);
      this.depuisCache.set(null);
      this.loadedAt = Date.now();
      try {
        const c: MeteoCache = { jour: jourLocal(new Date()), savedAt: this.loadedAt, hourly: h };
        localStorage.setItem(CACHE_KEY, JSON.stringify(c));
      } catch { /* stockage plein ou indisponible : pas de copie locale */ }
    } catch (e) {
      console.error('Météo indisponible', e);
      if (this.depuisCache() === null && !this.hourly()) this.restaurer();
    } finally {
      this.loading = false;
    }
  }

  private atIndex(i: number): Wx {
    const h = this.hourly();
    if (!h || h.temp[i] == null) return EMPTY;
    return {
      temp: Math.round(h.temp[i]),
      feels: Math.round(h.feels[i] ?? h.temp[i]),
      uv: Math.round(h.uv[i] ?? 0),
      rain: Math.round(h.rain[i] ?? 0),
      wind: Math.round(h.wind[i] ?? 0),
      cloud: Math.round(h.cloud[i] ?? 0),
      night: this.isNight(i),
      live: true,
      sim: false,
    };
  }

  /**
   * Météo à l'heure donnée (0-23 aujourd'hui, 24-47 demain). À appeler dans un computed : lit un signal.
   * Tient compte de la météo imposée par le menu Démo (sinon : prévisions réelles).
   */
  at(hour: number): Wx {
    const i = Math.min(47, Math.max(0, Math.round(hour)));
    const d = this.demo.meteo();
    if (d !== 'reelle') return { ...METEO_SIMULEE[d], night: this.isNight(i), live: false, sim: true };
    return this.atIndex(i);
  }

  /** Prévisions réelles, sans la simulation du menu Démo. */
  atReel(hour: number): Wx {
    return this.atIndex(Math.min(47, Math.max(0, Math.round(hour))));
  }

  /** Quatre créneaux de 2 h à partir de l'heure donnée (dans les 48 h prévues). */
  slots(from: number, count = 4, step = 2): { label: string; w: Wx }[] {
    const out: { label: string; w: Wx }[] = [];
    for (let k = 0; k < count; k++) {
      const i = from + k * step;
      if (i > 47) break;
      const w = this.at(i);
      if (w.live || w.sim) out.push({ label: `${i % 24} h`, w });
    }
    return out;
  }

  /** Première heure de pluie probable (≥ 60 %) après l'heure donnée, dans les 48 h prévues. */
  rainAlert(from: number): RainAlert | null {
    const d = this.demo.meteo();
    if (d === 'pluie') return { tomorrow: false, hour: (from + 1) % 24, prob: METEO_SIMULEE.pluie.rain };
    if (d !== 'reelle') return null;
    const h = this.hourly();
    if (!h) return null;
    for (let i = from + 1; i < h.rain.length; i++) {
      if ((h.rain[i] ?? 0) >= 60) return { tomorrow: i >= 24, hour: i % 24, prob: Math.round(h.rain[i]) };
    }
    return null;
  }

  label(w: Wx): string {
    return w.rain >= 60 ? 'Pluie' : w.rain >= 30 ? 'Pluie possible' : 'Sec';
  }

  sky(w: Wx): string {
    if (w.rain >= 60) return 'Pluvieux';
    if (w.rain >= 30) return 'Nuageux, pluie possible';
    if (w.night) return w.cloud >= 70 ? 'Nuit couverte' : 'Nuit claire';
    return w.cloud >= 70 ? 'Couvert' : w.cloud >= 30 ? 'Partiellement nuageux' : 'Ensoleillé';
  }

  /** Icône cohérente avec sky() : pluie, lune la nuit, nuage par ciel couvert, soleil sinon. */
  icon(w: Wx): IconName {
    if (w.rain >= 50) return 'rain';
    if (w.night) return 'moon';
    return w.cloud >= 70 ? 'cloud' : 'sun';
  }

  /** Index horaire (0 = aujourd'hui 00 h, 24 = demain 00 h) -> soleil sous l'horizon au milieu de l'heure ? */
  private isNight(i: number): boolean {
    const d = this.demo.maintenant();
    d.setHours(0, 0, 0, 0);
    d.setTime(d.getTime() + (i + 0.5) * 3_600_000);
    const { lat, lng } = WALKWISE.pilotZone.center;
    return SunCalc.getPosition(d, lat, lng).altitude < 0;
  }

  uvLabel(uv: number): string {
    return uv < 3 ? 'Faible' : uv < 6 ? 'Modéré' : uv < 8 ? 'Élevé' : uv < 11 ? 'Très élevé' : 'Extrême';
  }
}
