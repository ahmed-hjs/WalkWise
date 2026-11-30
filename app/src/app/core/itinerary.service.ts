import { Injectable } from '@angular/core';
import { WALKWISE } from './walkwise.config';
import { PointEauRepos, Signalement, ZoneOmbre } from './models';
import { Mode } from './weather.service';

export interface LL { lat: number; lng: number; }
export interface Candidate { id: string; coords: LL[]; distance: number; duration: number; }
export interface Evaluated extends Candidate {
  shade: number;    // part du trajet à l'ombre, 0-1
  score: number;    // score de confort sur 10
  flooded: number;  // zones inondées signalées traversées
  water: number;    // points d'eau à moins de 50 m du tracé
}
export interface Plan {
  short: Evaluated;
  best: Evaluated;
  same: boolean;
  recommended: 'short' | 'best';
}
export interface Ctx {
  zones: ZoneOmbre[];
  points: PointEauRepos[];
  floods: Signalement[]; // signalements de type « inondation » encore valides
  hour: number;
  mode: Mode;
}

const WALK_SPEED = 1.35; // m/s ≈ 4,9 km/h
const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversine(a: LL, b: LL): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

export function length(coords: LL[]): number {
  let d = 0;
  for (let i = 1; i < coords.length; i++) d += haversine(coords[i - 1], coords[i]);
  return d;
}

/** Point situé à la fraction f (0-1) de la longueur du tracé. */
export function pointAt(coords: LL[], f: number): LL {
  const total = length(coords);
  let target = total * f;
  for (let i = 1; i < coords.length; i++) {
    const seg = haversine(coords[i - 1], coords[i]);
    if (target <= seg || i === coords.length - 1) {
      const t = seg === 0 ? 0 : Math.min(1, target / seg);
      return {
        lat: coords[i - 1].lat + (coords[i].lat - coords[i - 1].lat) * t,
        lng: coords[i - 1].lng + (coords[i].lng - coords[i - 1].lng) * t,
      };
    }
    target -= seg;
  }
  return coords[0];
}

function sample(coords: LL[], step: number): LL[] {
  const out: LL[] = [coords[0]];
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1];
    const b = coords[i];
    const n = Math.max(1, Math.round(haversine(a, b) / step));
    for (let k = 1; k <= n; k++) {
      out.push({ lat: a.lat + ((b.lat - a.lat) * k) / n, lng: a.lng + ((b.lng - a.lng) * k) / n });
    }
  }
  return out;
}

/** Distance (m) d'un point à un tracé, en projection locale. */
export function distToPolyline(p: LL, coords: LL[]): number {
  const kx = Math.cos(rad(p.lat)) * 111320;
  const ky = 110540;
  const X = (q: LL) => (q.lng - p.lng) * kx;
  const Y = (q: LL) => (q.lat - p.lat) * ky;
  let best = Infinity;
  for (let i = 1; i < coords.length; i++) {
    const ax = X(coords[i - 1]), ay = Y(coords[i - 1]);
    const bx = X(coords[i]), by = Y(coords[i]);
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2));
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Ombre ambiante due aux bâtiments quand le soleil est bas (estimation) :
 * nulle autour de 13 h, elle grandit en fin d'après-midi et le matin.
 */
export function ambientShade(hour: number): number {
  if (hour >= 13) {
    const v = hour <= 15 ? (hour - 13) * 0.09 : 0.18 + (hour - 15) * 0.285;
    return Math.min(0.9, v);
  }
  return Math.min(0.75, (13 - hour) * 0.15);
}

@Injectable({ providedIn: 'root' })
export class ItineraryService {
  // ---------- 1. Tracés candidats ----------

  /** Avec une clé OpenRouteService : tracés piétons réels. Sinon (ou en cas d'échec) : tracés estimés. */
  async fetchCandidates(
    o: LL,
    d: LL,
    zones: ZoneOmbre[],
  ): Promise<{ cands: Candidate[]; estimated: boolean; error?: string }> {
    if (WALKWISE.orsApiKey) {
      try {
        const cands = await this.fromOrs(o, d, zones);
        if (cands.length) return { cands, estimated: false };
      } catch (e) {
        console.error('OpenRouteService', e);
        return {
          cands: this.estimate(o, d, zones),
          estimated: true,
          error: 'Itinéraires en ligne indisponibles : tracés estimés.',
        };
      }
    }
    return { cands: this.estimate(o, d, zones), estimated: true };
  }

  private async fromOrs(o: LL, d: LL, zones: ZoneOmbre[]): Promise<Candidate[]> {
    const jobs: Promise<Candidate[]>[] = [this.ors([o, d], true)];
    // Détours via les zones les plus ombragées proches du trajet direct
    const near = zones
      .filter((z) => distToPolyline({ lat: z.lat, lng: z.lng }, [o, d]) <= 400)
      .sort((a, b) => b.score - a.score)
      .slice(0, 2);
    for (const z of near) jobs.push(this.ors([o, { lat: z.lat, lng: z.lng }, d], false).catch(() => []));
    const all = (await Promise.all(jobs)).flat();
    const seen = new Set<string>();
    return all.filter((c) => {
      const k = `${Math.round(c.distance / 5)}-${Math.round(c.duration / 5)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  private async ors(coords: LL[], alternatives: boolean): Promise<Candidate[]> {
    const body: Record<string, unknown> = {
      coordinates: coords.map((c) => [c.lng, c.lat]),
      instructions: false,
    };
    if (alternatives) body['alternative_routes'] = { target_count: 3, weight_factor: 1.8, share_factor: 0.6 };
    const res = await fetch('https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: WALKWISE.orsApiKey },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error('ORS ' + res.status);
    const data = (await res.json()) as {
      features: { geometry: { coordinates: [number, number][] }; properties: { summary: { distance: number; duration: number } } }[];
    };
    return data.features.map((f, i) => ({
      id: `ors-${alternatives ? 'a' : 'v'}${i}-${Math.round(f.properties.summary.distance)}`,
      coords: f.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })),
      distance: f.properties.summary.distance,
      duration: f.properties.summary.duration,
    }));
  }

  /** Tracés estimés hors ligne : deux coudes en L et des passages par les zones d'ombre. Pas de vraies rues. */
  private estimate(o: LL, d: LL, zones: ZoneOmbre[]): Candidate[] {
    const mk = (id: string, coords: LL[]): Candidate => {
      const dist = length(coords);
      return { id, coords, distance: dist, duration: dist / WALK_SPEED };
    };
    const out = [
      mk('est-a', [o, { lat: o.lat, lng: d.lng }, d]),
      mk('est-b', [o, { lat: d.lat, lng: o.lng }, d]),
    ];
    zones
      .filter((z) => distToPolyline({ lat: z.lat, lng: z.lng }, [o, d]) <= 400)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .forEach((z, i) => out.push(mk(`est-z${i}`, [o, { lat: z.lat, lng: z.lng }, d])));
    return out;
  }

  // ---------- 2. Évaluation et choix ----------

  evaluate(c: Candidate, ctx: Ctx): Evaluated {
    const pts = sample(c.coords, 8);
    const ambient = ambientShade(ctx.hour);
    let sum = 0;
    for (const p of pts) {
      let s = 0;
      for (const z of ctx.zones) {
        if (haversine(p, z) <= z.rayon) s = Math.max(s, z.score / 100);
      }
      sum += Math.max(s, ambient);
    }
    const shade = pts.length ? sum / pts.length : 0;
    const flooded = ctx.floods.filter((f) => distToPolyline(f, c.coords) <= 30).length;
    const water = ctx.points.filter((p) => p.type === 'eau' && distToPolyline(p, c.coords) <= 50).length;
    return { ...c, shade, score: Math.round(shade * 100) / 10, flooded, water };
  }

  choose(cands: Candidate[], ctx: Ctx): Plan {
    const ev = cands.map((c) => this.evaluate(c, ctx));
    const short = ev.reduce((a, b) => (b.duration < a.duration ? b : a));
    // Détour maximal accepté : +60 % + 2 min
    const ok = ev.filter((e) => e.duration <= short.duration * 1.6 + 120);

    let best: Evaluated;
    if (ctx.mode === 'pluie') {
      best = ok.reduce((a, b) =>
        b.flooded < a.flooded || (b.flooded === a.flooded && b.duration < a.duration) ? b : a);
    } else {
      const k = ctx.mode === 'canicule' ? 0.04 : 0.12; // points de score cédés par minute de détour
      const val = (e: Evaluated) =>
        e.score - (k * (e.duration - short.duration)) / 60 + (ctx.mode === 'canicule' ? Math.min(e.water, 3) * 0.15 : 0);
      best = ok.reduce((a, b) => (val(b) > val(a) ? b : a));
    }

    const same = best.id === short.id;
    let recommended: 'short' | 'best' = 'best';
    if (same) recommended = 'short';
    else if (ctx.mode === 'pluie') recommended = best.flooded < short.flooded ? 'best' : 'short';
    else if (best.duration > short.duration && best.shade - short.shade < 0.05) recommended = 'short';
    return { short, best, same, recommended };
  }
}
