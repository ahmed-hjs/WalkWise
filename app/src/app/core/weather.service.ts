import { Injectable, signal } from '@angular/core';
import { WALKWISE } from './walkwise.config';

export type Mode = 'normal' | 'pluie' | 'canicule';
export interface Wx { temp: number; uv: number; rain: number; live: boolean; sim: boolean; }

interface Hourly { temp: number[]; uv: number[]; rain: number[]; }

/** Météo Open-Meteo (gratuite, sans clé) + presets de simulation « Pluie » / « Canicule » du prototype. */
@Injectable({ providedIn: 'root' })
export class WeatherService {
  private hourly = signal<Hourly | null>(null);
  private loading = false;

  async load() {
    if (this.hourly() || this.loading) return;
    this.loading = true;
    const { lat, lng } = WALKWISE.pilotZone.center;
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
      '&hourly=temperature_2m,uv_index,precipitation_probability&timezone=auto&forecast_days=1';
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      const d = (await res.json()) as {
        hourly: { temperature_2m: number[]; uv_index: number[]; precipitation_probability: number[] };
      };
      this.hourly.set({ temp: d.hourly.temperature_2m, uv: d.hourly.uv_index, rain: d.hourly.precipitation_probability });
    } catch (e) {
      console.error('Météo indisponible', e);
    } finally {
      this.loading = false;
    }
  }

  /** Météo à l'heure donnée (0-23). Appeler au sein d'un computed : lit un signal. */
  at(hour: number, mode: Mode = 'normal'): Wx {
    if (mode === 'pluie') return { temp: 14, uv: 2, rain: 80, live: false, sim: true };
    if (mode === 'canicule') return { temp: 41, uv: 11, rain: 0, live: false, sim: true };
    const h = this.hourly();
    const i = Math.min(23, Math.max(0, Math.round(hour)));
    if (h && h.temp[i] != null) {
      return {
        temp: Math.round(h.temp[i]),
        uv: Math.round(h.uv[i] ?? 0),
        rain: Math.round(h.rain[i] ?? 0),
        live: true,
        sim: false,
      };
    }
    return { temp: 0, uv: 0, rain: 0, live: false, sim: false };
  }

  label(w: Wx): string {
    return w.rain >= 60 ? 'Pluie' : w.rain >= 30 ? 'Pluie possible' : 'Sec';
  }
}
