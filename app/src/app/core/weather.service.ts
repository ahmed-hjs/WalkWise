import { Injectable, signal } from '@angular/core';
import { WALKWISE } from './walkwise.config';

export type Mode = 'normal' | 'pluie' | 'canicule';
export interface Wx { temp: number; feels: number; uv: number; rain: number; wind: number; live: boolean; sim: boolean; }
export interface RainAlert { tomorrow: boolean; hour: number; prob: number; }

interface Hourly { temp: number[]; feels: number[]; uv: number[]; rain: number[]; wind: number[]; }

const EMPTY: Wx = { temp: 0, feels: 0, uv: 0, rain: 0, wind: 0, live: false, sim: false };

/** Météo Open-Meteo (gratuite, sans clé) + presets de simulation « Pluie » / « Canicule » du prototype. */
@Injectable({ providedIn: 'root' })
export class WeatherService {
  private hourly = signal<Hourly | null>(null);
  private loading = false;
  private loadedAt = 0;

  /** Charge 2 jours de prévisions heure par heure (index 0 = aujourd'hui 00 h). Recharge après 30 min. */
  async load() {
    if (this.loading) return;
    if (this.hourly() && Date.now() - this.loadedAt < 30 * 60 * 1000) return;
    this.loading = true;
    const { lat, lng } = WALKWISE.pilotZone.center;
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
      '&hourly=temperature_2m,apparent_temperature,uv_index,precipitation_probability,wind_speed_10m' +
      '&timezone=auto&forecast_days=2';
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      const d = (await res.json()) as {
        hourly: {
          temperature_2m: number[]; apparent_temperature: number[]; uv_index: number[];
          precipitation_probability: number[]; wind_speed_10m: number[];
        };
      };
      this.hourly.set({
        temp: d.hourly.temperature_2m,
        feels: d.hourly.apparent_temperature,
        uv: d.hourly.uv_index,
        rain: d.hourly.precipitation_probability,
        wind: d.hourly.wind_speed_10m,
      });
      this.loadedAt = Date.now();
    } catch (e) {
      console.error('Météo indisponible', e);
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
      live: true,
      sim: false,
    };
  }

  /** Météo à l'heure donnée (0-23, aujourd'hui). À appeler dans un computed : lit un signal. */
  at(hour: number, mode: Mode = 'normal'): Wx {
    if (mode === 'pluie') return { temp: 14, feels: 12, uv: 2, rain: 80, wind: 25, live: false, sim: true };
    if (mode === 'canicule') return { temp: 41, feels: 44, uv: 11, rain: 0, wind: 8, live: false, sim: true };
    return this.atIndex(Math.min(23, Math.max(0, Math.round(hour))));
  }

  /** Quatre créneaux de 2 h à partir de l'heure donnée (dans les 48 h prévues). */
  slots(from: number, count = 4, step = 2): { label: string; w: Wx }[] {
    const out: { label: string; w: Wx }[] = [];
    for (let k = 0; k < count; k++) {
      const i = from + k * step;
      if (i > 47) break;
      const w = this.atIndex(i);
      if (w.live) out.push({ label: `${i % 24} h`, w });
    }
    return out;
  }

  /** Première heure de pluie probable (≥ 60 %) après l'heure donnée, dans les 48 h prévues. */
  rainAlert(from: number): RainAlert | null {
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
    return w.rain >= 60 ? 'Pluvieux' : w.rain >= 30 ? 'Nuageux, pluie possible' : 'Ensoleillé';
  }

  uvLabel(uv: number): string {
    return uv < 3 ? 'Faible' : uv < 6 ? 'Modéré' : uv < 8 ? 'Élevé' : uv < 11 ? 'Très élevé' : 'Extrême';
  }
}
