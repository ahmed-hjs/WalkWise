// Navigation guidée (écran 5) : instructions pas à pas et suivi de la position le long du tracé choisi.
// Fonctions pures (testées dans navigation.spec.ts) ; l'affichage et le GPS sont dans la page Carte.

export interface LL { lat: number; lng: number; }

export type Manoeuvre =
  | 'depart' | 'left' | 'right' | 'sharp-left' | 'sharp-right' | 'slight-left' | 'slight-right'
  | 'straight' | 'uturn' | 'roundabout' | 'arrive';

/** Une instruction, déclenchée au point d'indice `at` du tracé. */
export interface Step {
  text: string;
  manoeuvre: Manoeuvre;
  at: number;
  name?: string;
}

/** Étape OpenRouteService (GeoJSON, `instructions: true`, `language: 'fr'`). */
export interface OrsStep {
  type: number;
  instruction: string;
  name?: string;
  way_points: [number, number];
}

// Types de manœuvre ORS : 0 gauche, 1 droite, 2 serré à gauche, 3 serré à droite, 4 légèrement à gauche,
// 5 légèrement à droite, 6 tout droit, 7 entrer dans le rond-point, 8 sortir du rond-point, 9 demi-tour,
// 10 arrivée, 11 départ, 12 serrer à gauche, 13 serrer à droite.
const ORS_TYPES: Record<number, Manoeuvre> = {
  0: 'left', 1: 'right', 2: 'sharp-left', 3: 'sharp-right', 4: 'slight-left', 5: 'slight-right',
  6: 'straight', 7: 'roundabout', 8: 'roundabout', 9: 'uturn', 10: 'arrive', 11: 'depart',
  12: 'slight-left', 13: 'slight-right',
};

/**
 * Étapes OpenRouteService -> Step. Les arrivées intermédiaires (passage par une zone d'ombre) sont retirées :
 * seule la dernière arrivée est gardée.
 */
export function stepsFromOrs(segments: { steps: OrsStep[] }[]): Step[] {
  const out: Step[] = [];
  segments.forEach((seg, si) => {
    for (const s of seg.steps ?? []) {
      const m = ORS_TYPES[s.type] ?? 'straight';
      const dernier = si === segments.length - 1;
      if (m === 'arrive' && !dernier) continue;
      if (m === 'depart' && si > 0) continue;
      out.push({ text: s.instruction, manoeuvre: m, at: s.way_points[0], name: s.name && s.name !== '-' ? s.name : undefined });
    }
  });
  return out;
}

const R = 6371000;
const rad = Math.PI / 180;

export function distance(a: LL, b: LL): number {
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Cap de a vers b, en degrés (0 = nord, 90 = est). */
export function cap(a: LL, b: LL): number {
  const y = Math.sin((b.lng - a.lng) * rad) * Math.cos(b.lat * rad);
  const x = Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lng - a.lng) * rad);
  return ((Math.atan2(y, x) / rad) + 360) % 360;
}

const POINTS = ['le nord', 'le nord-est', 'l’est', 'le sud-est', 'le sud', 'le sud-ouest', 'l’ouest', 'le nord-ouest'];

/**
 * Instructions déduites de la géométrie, quand le tracé ne vient pas d'OpenRouteService (tracés estimés) :
 * un virage est un changement de cap de plus de 30° entre deux tronçons d'au moins 8 m.
 */
export function stepsFromGeometry(coords: LL[]): Step[] {
  if (coords.length < 2) return [];
  // Points utiles : on ignore les sommets trop proches (bruit du tracé)
  const idx = [0];
  for (let i = 1; i < coords.length; i++) if (distance(coords[idx[idx.length - 1]], coords[i]) >= 8) idx.push(i);
  if (idx[idx.length - 1] !== coords.length - 1) idx.push(coords.length - 1);
  const steps: Step[] = [{
    text: `Partez vers ${POINTS[Math.round(cap(coords[idx[0]], coords[idx[1] ?? idx[0]]) / 45) % 8]}`,
    manoeuvre: 'depart', at: 0,
  }];
  for (let k = 1; k < idx.length - 1; k++) {
    const avant = cap(coords[idx[k - 1]], coords[idx[k]]);
    const apres = cap(coords[idx[k]], coords[idx[k + 1]]);
    const d = ((apres - avant + 540) % 360) - 180; // -180..180, positif = à droite
    const a = Math.abs(d);
    if (a < 30) continue;
    const cote = d > 0 ? 'droite' : 'gauche';
    let m: Manoeuvre; let t: string;
    if (a > 150) { m = 'uturn'; t = 'Faites demi-tour'; }
    else if (a > 110) { m = d > 0 ? 'sharp-right' : 'sharp-left'; t = `Tournez franchement à ${cote}`; }
    else if (a > 55) { m = d > 0 ? 'right' : 'left'; t = `Tournez à ${cote}`; }
    else { m = d > 0 ? 'slight-right' : 'slight-left'; t = `Tournez légèrement à ${cote}`; }
    steps.push({ text: t, manoeuvre: m, at: idx[k] });
  }
  steps.push({ text: 'Vous êtes arrivé', manoeuvre: 'arrive', at: coords.length - 1 });
  return steps;
}

export interface NavState {
  /** Mètres parcourus le long du tracé. */
  progress: number;
  remaining: number;
  /** Point du tracé le plus proche de la position. */
  snapped: LL;
  distToRoute: number;
  offRoute: boolean;
  /** Prochaine instruction et distance jusqu'à elle. */
  next: Step | null;
  distToNext: number;
  arrived: boolean;
}

/** Suit une position le long d'un tracé : progression, prochaine instruction, écart, arrivée. */
export class RouteTracker {
  readonly cum: number[] = [0];
  readonly total: number;
  private last = 0;

  constructor(readonly coords: LL[], readonly steps: Step[], private offRouteM = 40, private arriveM = 20) {
    for (let i = 1; i < coords.length; i++) this.cum.push(this.cum[i - 1] + distance(coords[i - 1], coords[i]));
    this.total = this.cum[this.cum.length - 1] ?? 0;
  }

  /** Point du tracé à `d` mètres du départ. */
  pointAt(d: number): LL {
    const c = this.coords;
    if (d <= 0 || c.length < 2) return c[0];
    if (d >= this.total) return c[c.length - 1];
    let i = 1;
    while (i < c.length - 1 && this.cum[i] < d) i++;
    const seg = this.cum[i] - this.cum[i - 1] || 1;
    const t = (d - this.cum[i - 1]) / seg;
    return { lat: c[i - 1].lat + (c[i].lat - c[i - 1].lat) * t, lng: c[i - 1].lng + (c[i].lng - c[i - 1].lng) * t };
  }

  locate(p: LL): NavState {
    // Projection sur le tracé. On cherche d'abord un peu avant / après la dernière position connue
    // (évite de « sauter » sur un autre passage du même tracé), puis partout si on s'en est éloigné.
    let best = this.project(p, this.last - 60, this.last + 400);
    if (best.d > this.offRouteM) {
      const tout = this.project(p, -Infinity, Infinity);
      if (tout.d < best.d) best = tout;
    }
    const offRoute = best.d > this.offRouteM;
    if (!offRoute) this.last = Math.max(this.last - 30, best.along); // pas de recul brutal (GPS qui saute)
    const progress = this.last;
    const remaining = Math.max(0, this.total - progress);
    const fin = this.coords[this.coords.length - 1];
    const arrived = remaining < this.arriveM || distance(p, fin) < this.arriveM;
    let next: Step | null = null;
    for (const s of this.steps) {
      if (this.cum[s.at] > progress + 3) { next = s; break; }
    }
    if (!next && this.steps.length) next = this.steps[this.steps.length - 1];
    const distToNext = next ? Math.max(0, this.cum[next.at] - progress) : remaining;
    return { progress, remaining, snapped: best.pt, distToRoute: best.d, offRoute, next, distToNext, arrived };
  }

  private project(p: LL, from: number, to: number): { d: number; along: number; pt: LL } {
    const c = this.coords;
    const kx = Math.cos(p.lat * rad) * 111320, ky = 110540;
    let best = { d: Infinity, along: 0, pt: c[0] };
    for (let i = 1; i < c.length; i++) {
      if (this.cum[i] < from || this.cum[i - 1] > to) continue;
      const ax = (c[i - 1].lng - p.lng) * kx, ay = (c[i - 1].lat - p.lat) * ky;
      const bx = (c[i].lng - p.lng) * kx, by = (c[i].lat - p.lat) * ky;
      const ex = bx - ax, ey = by - ay;
      const l2 = ex * ex + ey * ey;
      const t = l2 ? Math.max(0, Math.min(1, -(ax * ex + ay * ey) / l2)) : 0;
      const d = Math.hypot(ax + t * ex, ay + t * ey);
      if (d < best.d) {
        best = {
          d,
          along: this.cum[i - 1] + t * (this.cum[i] - this.cum[i - 1]),
          pt: { lat: c[i - 1].lat + (c[i].lat - c[i - 1].lat) * t, lng: c[i - 1].lng + (c[i].lng - c[i - 1].lng) * t },
        };
      }
    }
    return best;
  }
}

/** « 120 m », « 1,2 km ». */
export function fmtDistance(m: number): string {
  if (m < 1000) return `${Math.max(0, Math.round(m / 10) * 10)} m`;
  return `${(m / 1000).toFixed(1).replace('.', ',')} km`;
}
