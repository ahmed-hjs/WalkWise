import { Injectable } from '@angular/core';
import { WALKWISE } from './walkwise.config';
import { PointEauRepos, Signalement, ZoneOmbre, ZonePluie } from './models';
import { Mode } from './weather.service';
import { stepsFromOrs } from './navigation';
import type { OrsStep, Step } from './navigation';
import { ALTITUDE_MIN, IndexOmbre, soleil } from './ombre';

export interface LL { lat: number; lng: number; }
export interface Candidate {
  id: string; coords: LL[]; distance: number; duration: number;
  /** Instructions pas à pas (OpenRouteService, en français) ; absentes pour les tracés estimés. */
  steps?: Step[];
}
export interface Evaluated extends Candidate {
  shade: number;    // part du trajet à l'ombre, 0-1
  score: number;    // score de confort sur 10
  flooded: number;  // zones inondées signalées traversées
  boue: number;     // zones de pluie (flaques, boue) traversées
  risque: number;   // par temps de pluie : flooded + boue (un signalement récent compte autant qu'une zone)
  water: number;    // points d'eau à moins de 50 m du tracé
  calc: number;     // part du tracé où l'ombre est calculée (bâtiments connus à moins de 60 m), 0-1
  night: boolean;   // soleil couché à l'heure de départ : l'ombre ne compte pas
}
export interface Plan {
  short: Evaluated;
  best: Evaluated;
  same: boolean;
  recommended: 'short' | 'best';
  /** calcul = bâtiments OSM + position du soleil ; estimation = heuristique horaire (données absentes). */
  source: 'calcul' | 'estimation';
  /** Ciel couvert (≥ 50 %) : l'ombre pèse moins dans le choix de l'itinéraire confortable. */
  overcast: boolean;
  /** Soleil couché à l'heure de départ : pas de score d'ombre, le plus court est recommandé. */
  night: boolean;
}
export interface Ctx {
  zones: ZoneOmbre[];
  points: PointEauRepos[];
  floods: Signalement[]; // signalements de type « inondation » encore valides
  /** Zones de pluie relevées (flaques, boue) : comptées seulement par temps de pluie. */
  zonesPluie?: Pick<ZonePluie, 'lat' | 'lng' | 'rayon'>[];
  hour: number;
  mode: Mode;
  /** Date et heure de départ exactes (sinon : aujourd'hui à `hour` h). */
  date?: Date;
  /** Index des bâtiments et arbres (OmbreService). Absent ou null : estimation horaire. */
  ombre?: IndexOmbre | null;
  /** Couverture nuageuse à l'heure de départ, 0-100 (Open-Meteo). */
  cloud?: number;
  /** Allure de l'utilisateur en m/s (Préférences). Absente : durées d'OpenRouteService. */
  speed?: number;
}

/** Zone à contourner : centre et rayon en mètres. */
export interface ZoneAEviter { lat: number; lng: number; rayon: number }

/**
 * Zones à faire éviter par OpenRouteService (option avoid_polygons) : celles proches du trajet direct,
 * hors celles qui contiennent le départ ou l'arrivée (sinon aucun tracé n'est possible). Cercle -> polygone à 12 côtés.
 * Renvoie null s'il n'y a rien à éviter.
 */
export function polygonesAEviter(zones: ZoneAEviter[], o: LL, d: LL, max = 25): { type: 'MultiPolygon'; coordinates: number[][][][] } | null {
  const proches = zones
    .filter((z) => distToPolyline({ lat: z.lat, lng: z.lng }, [o, d]) <= 400 + z.rayon)
    .filter((z) => haversineM(o, z) > z.rayon + 5 && haversineM(d, z) > z.rayon + 5)
    .slice(0, max);
  if (!proches.length) return null;
  const coordinates = proches.map((z) => {
    const r = z.rayon + 3; // petite marge : passer à côté, pas au bord de la flaque
    const dLat = r / 111_320;
    const dLng = r / (111_320 * Math.cos((z.lat * Math.PI) / 180));
    const ring = Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * 2 * Math.PI;
      return [Number((z.lng + dLng * Math.cos(a)).toFixed(6)), Number((z.lat + dLat * Math.sin(a)).toFixed(6))];
    });
    ring.push(ring[0]);
    return [ring];
  });
  return { type: 'MultiPolygon', coordinates };
}

function haversineM(a: LL, b: LL): number {
  const R = 6_371_000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Aujourd'hui à l'heure donnée (heure locale de l'appareil). */
export function dateAt(hour: number, base = new Date()): Date {
  const d = new Date(base);
  d.setHours(Math.floor(hour), Math.round((hour % 1) * 60), 0, 0);
  return d;
}

/** Poids de l'ombre dans le choix : par ciel couvert, le soleil direct gêne moins. */
export function shadeWeight(cloud?: number): number {
  if (cloud == null) return 1;
  return cloud >= 80 ? 0.35 : cloud >= 50 ? 0.7 : 1;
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
 * Repli quand les bâtiments ne sont pas chargés. Ombre ambiante due aux bâtiments quand le soleil est bas (estimation) :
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
    aEviter: ZoneAEviter[] = [],
  ): Promise<{ cands: Candidate[]; estimated: boolean; error?: string }> {
    if (WALKWISE.orsApiKey) {
      try {
        const cands = await this.fromOrs(o, d, zones, aEviter);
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

  private async fromOrs(o: LL, d: LL, zones: ZoneOmbre[], aEviter: ZoneAEviter[]): Promise<Candidate[]> {
    // Par défaut, le profil piéton d'OpenRouteService suit la préférence « recommended », qui privilégie les rues
    // calmes et peut faire des détours : le vrai plus court vient de preference: 'shortest'. La version
    // « recommended » reste un candidat (souvent plus agréable), évalué comme les autres.
    const jobs: Promise<Candidate[]>[] = [
      this.ors([o, d], true, 'shortest').catch(() => this.ors([o, d], true)),
      this.ors([o, d], false, 'recommended').catch(() => []),
    ];
    // Détours via les zones les plus ombragées proches du trajet direct
    const near = zones
      .filter((z) => distToPolyline({ lat: z.lat, lng: z.lng }, [o, d]) <= 400)
      .sort((a, b) => b.score - a.score)
      .slice(0, 2);
    for (const z of near) jobs.push(this.ors([o, { lat: z.lat, lng: z.lng }, d], false, 'shortest').catch(() => []));
    // Tracé « au sec » qui contourne les zones de pluie et les inondations signalées. Toujours demandé : passer en
    // mode Pluie ne refait pas d'appel réseau, le choix se fait parmi les candidats déjà reçus.
    const evit = polygonesAEviter(aEviter, o, d);
    if (evit) jobs.push(this.ors([o, d], false, 'shortest', evit).catch(() => []));
    const all = (await Promise.all(jobs)).flat();
    const seen = new Set<string>();
    return all.filter((c) => {
      const k = `${Math.round(c.distance / 5)}-${Math.round(c.duration / 5)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  private async ors(
    coords: LL[], alternatives: boolean, preference?: 'shortest' | 'recommended', avoid?: object,
  ): Promise<Candidate[]> {
    const body: Record<string, unknown> = {
      coordinates: coords.map((c) => [c.lng, c.lat]),
      instructions: true,   // pour la navigation guidée
      language: 'fr',
      units: 'm',
    };
    if (preference) body['preference'] = preference;
    if (avoid) body['options'] = { avoid_polygons: avoid };
    if (alternatives) body['alternative_routes'] = { target_count: 3, weight_factor: 1.8, share_factor: 0.6 };
    const res = await fetch('https://api.heigit.org/openrouteservice/v2/directions/foot-walking/geojson', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: WALKWISE.orsApiKey },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error('ORS ' + res.status);
    const data = (await res.json()) as {
      features: {
        geometry: { coordinates: [number, number][] };
        properties: { summary: { distance: number; duration: number }; segments?: { steps: OrsStep[] }[] };
      }[];
    };
    return data.features.map((f, i) => ({
      id: `ors-${avoid ? 'sec' : alternatives ? 'a' : 'v'}${i}-${Math.round(f.properties.summary.distance)}`,
      coords: f.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })),
      distance: f.properties.summary.distance,
      duration: f.properties.summary.duration,
      steps: f.properties.segments ? stepsFromOrs(f.properties.segments) : undefined,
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

  /**
   * Ombre le long du tracé, point par point (tous les 8 m) : d = distance depuis le départ (m), s = 0 à 1.
   * Sert au score (moyenne) et à la navigation guidée (ombre du prochain tronçon).
   */
  shadeProfile(c: Candidate, ctx: Ctx): { d: number; s: number; known: boolean }[] {
    const pts = sample(c.coords, 8);
    const idx = ctx.ombre && !ctx.ombre.vide ? ctx.ombre : null;
    // Position du soleil (SunCalc, local) calculée une fois par tracé : elle varie très peu sur 1 à 2 km
    const sun = soleil(ctx.date ?? dateAt(ctx.hour), pts[0].lat, pts[0].lng);
    const night = sun.altitude < ALTITUDE_MIN;
    const ambient = ambientShade(ctx.hour % 24);
    const out: { d: number; s: number; known: boolean }[] = [];
    let d = 0;
    pts.forEach((p, i) => {
      if (i > 0) d += haversine(pts[i - 1], p);
      if (night) { out.push({ d, s: 1, known: false }); return; } // pas de soleil : rien à éviter
      let s = 0;
      // Zones d'ombre manuelles (mode admin) : arbres, auvents, arcades absents d'OSM
      for (const z of ctx.zones) {
        if (haversine(p, z) <= z.rayon) s = Math.max(s, z.score / 100);
      }
      let known = false;
      if (idx && idx.couvert(p)) {
        s = Math.max(s, idx.niveau(p, sun)); // bâtiments et arbres connus autour : calcul réel
        known = true;
      } else {
        s = Math.max(s, ambient);            // aucun bâtiment connu à moins de 60 m : estimation horaire
      }
      out.push({ d, s, known });
    });
    return out;
  }

  evaluate(c: Candidate, ctx: Ctx): Evaluated {
    const prof = this.shadeProfile(c, ctx);
    const night = soleil(ctx.date ?? dateAt(ctx.hour), c.coords[0].lat, c.coords[0].lng).altitude < ALTITUDE_MIN;
    const shade = prof.length ? prof.reduce((a, p) => a + p.s, 0) / prof.length : 0;
    const calc = prof.length && !night ? prof.filter((p) => p.known).length / prof.length : 0;
    const flooded = ctx.floods.filter((f) => distToPolyline(f, c.coords) <= 30).length;
    const boue = (ctx.zonesPluie ?? []).filter((z) => distToPolyline({ lat: z.lat, lng: z.lng }, c.coords) <= z.rayon).length;
    const water = ctx.points.filter((p) => p.type === 'eau' && distToPolyline(p, c.coords) <= 50).length;
    const duration = ctx.speed && ctx.speed > 0 ? c.distance / ctx.speed : c.duration;
    return { ...c, duration, shade, score: Math.round(shade * 100) / 10, flooded, boue, risque: flooded + boue, water, calc, night };
  }

  choose(cands: Candidate[], ctx: Ctx): Plan {
    const ev = cands.map((c) => this.evaluate(c, ctx));
    const short = ev.reduce((a, b) => (b.duration < a.duration ? b : a));
    // Détour maximal accepté : +60 % + 2 min
    const ok = ev.filter((e) => e.duration <= short.duration * 1.6 + 120);

    let best: Evaluated;
    if (ctx.mode === 'pluie') {
      best = ok.reduce((a, b) =>
        b.risque < a.risque || (b.risque === a.risque && b.duration < a.duration) ? b : a);
    } else {
      const k = ctx.mode === 'canicule' ? 0.04 : 0.12; // points de score cédés par minute de détour
      const w = ctx.mode === 'canicule' ? 1 : shadeWeight(ctx.cloud);
      const val = (e: Evaluated) =>
        w * e.score - (k * (e.duration - short.duration)) / 60 + (ctx.mode === 'canicule' ? Math.min(e.water, 3) * 0.15 : 0);
      best = ok.reduce((a, b) => (val(b) > val(a) ? b : a));
    }

    const same = best.id === short.id;
    const night = short.night;
    let recommended: 'short' | 'best' = 'best';
    if (same || (night && ctx.mode !== 'pluie')) recommended = 'short';
    else if (ctx.mode === 'pluie') recommended = best.risque < short.risque ? 'best' : 'short';
    else if (best.duration > short.duration && best.shade - short.shade < 0.05) recommended = 'short';
    const source: Plan['source'] = ctx.ombre && !ctx.ombre.vide && Math.max(short.calc, best.calc) > 0 ? 'calcul' : 'estimation';
    const overcast = !night && ctx.mode === 'normal' && (ctx.cloud ?? 0) >= 50;
    return { short, best, same, recommended, source, overcast, night };
  }
}
