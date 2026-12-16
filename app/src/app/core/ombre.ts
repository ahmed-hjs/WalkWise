// Calcul d'ombre par lancer de rayons 2.5D (dossier technique, section 3.3).
//
// Un bâtiment est un polygone avec une hauteur. Un point de la rue est à l'ombre si, en partant de ce point
// vers le soleil, le rayon rencontre une façade plus haute que le rayon à cet endroit.
// La position du soleil vient de SunCalc (calcul local, sans réseau). Les bâtiments et les arbres viennent
// d'OpenStreetMap, extraits une fois par scripts/extraire-batiments.mjs dans assets/ombre/batiments.json.
//
// Limites assumées : hauteur constante par bâtiment, relief ignoré, arbres approximés par des disques,
// ombre supposée fixe pendant un trajet de 10 à 15 minutes.

import * as SunCalc from 'suncalc';

export interface LatLng { lat: number; lng: number; }

/** Bâtiment : hauteur (m) et contour [lng, lat]. s = provenance de la hauteur (h = tag, n = étages, d = défaut). */
export interface Bat { h: number; r: [number, number][]; s?: 'h' | 'n' | 'd'; }
/** Arbre : position, rayon du houppier r (m) et hauteur h (m). */
export interface Arbre { lat: number; lng: number; r: number; h?: number; }

/** Contenu de assets/ombre/batiments.json. */
export interface DonneesOmbre {
  v: number;
  genere?: string;
  source?: string;
  stats?: { batiments: number; hauteurTag: number; etages: number; defaut: number; arbres: number };
  bats: Bat[];
  arbres: Arbre[];
}

export interface Soleil {
  /** Azimut SunCalc (rad) : mesuré depuis le sud, positif vers l'ouest. */
  azimuth: number;
  /** Hauteur au-dessus de l'horizon (rad). */
  altitude: number;
  /** Direction horizontale vers le soleil, en (est, nord). */
  ux: number;
  uy: number;
  tanA: number;
}

/** Niveaux d'ombre renvoyés pour un point (0 = plein soleil, 1 = pas de soleil du tout). */
export const OMBRE = { soleil: 0, arbre: 0.65, batiment: 0.9, nuit: 1 } as const;

/** Sous ~3° de hauteur, le soleil est considéré couché (ou masqué par l'horizon urbain). */
export const ALTITUDE_MIN = 0.05;
/** Portée maximale d'une ombre prise en compte (m) : évite des rayons de plusieurs km au coucher du soleil. */
export const PORTEE_MAX = 250;
/**
 * Un point est « couvert » par les données si un bâtiment connu se trouve à moins de cette distance (m).
 * Au-delà, l'absence de bâtiment peut venir d'un trou dans OSM / Overture : on ne conclut pas « plein soleil ».
 */
export const RAYON_COUVERTURE = 60;

/** Ombres portées à dessiner sur la carte : polygones [lat, lng] et disques d'ombre des arbres. */
export interface OmbresPortees {
  bats: [number, number][][];
  arbres: { lat: number; lng: number; r: number }[];
}

const KY = 110540; // mètres par degré de latitude

export function soleil(quand: Date, lat: number, lng: number): Soleil {
  const { azimuth, altitude } = SunCalc.getPosition(quand, lat, lng);
  return { azimuth, altitude, ux: -Math.sin(azimuth), uy: -Math.cos(azimuth), tanA: Math.tan(altitude) };
}

/**
 * Le rayon partant de l'origine (0, 0) vers le soleil coupe-t-il la façade [a, b] (coordonnées en mètres,
 * relatives au point testé) sous une façade de hauteur h ?
 */
function coupe(ax: number, ay: number, bx: number, by: number, h: number, s: Soleil): boolean {
  const ex = bx - ax, ey = by - ay;
  const den = s.ux * ey - s.uy * ex;
  if (Math.abs(den) < 1e-9) return false;            // rayon parallèle à la façade
  const t = (ax * ey - ay * ex) / den;               // distance horizontale du point à la façade
  if (t <= 0) return false;
  const f = (ax * s.uy - ay * s.ux) / den;           // position sur la façade (0 à 1)
  return f >= 0 && f <= 1 && h > t * s.tanA;
}

/**
 * Version directe (sans index), telle que décrite dans le dossier : teste toutes les façades.
 * Sert de référence dans les tests ; dans l'app, utiliser IndexOmbre (beaucoup plus rapide).
 */
export function ombrePoint(p: LatLng, quand: Date, bats: Bat[]): boolean {
  const s = soleil(quand, p.lat, p.lng);
  if (s.altitude < ALTITUDE_MIN) return true;
  const kx = Math.cos((p.lat * Math.PI) / 180) * 111320;
  for (const b of bats) {
    for (let i = 0; i < b.r.length - 1; i++) {
      const ax = (b.r[i][0] - p.lng) * kx, ay = (b.r[i][1] - p.lat) * KY;
      const bx = (b.r[i + 1][0] - p.lng) * kx, by = (b.r[i + 1][1] - p.lat) * KY;
      if (coupe(ax, ay, bx, by, b.h, s)) return true;
    }
  }
  return false;
}

/**
 * Index spatial des façades et des arbres (grille de 25 m), pour tester des centaines de points par itinéraire
 * sans parcourir tous les bâtiments de la zone. Les coordonnées sont converties une fois en mètres autour
 * d'une origine locale (zone de quelques km : erreur négligeable).
 */
export class IndexOmbre {
  readonly nbBatiments: number;
  readonly nbArbres: number;
  readonly hMax: number;
  /** Part des bâtiments dont la hauteur vient d'OSM (tag height ou nombre d'étages), 0-1. */
  readonly couverture: number;

  private lat0: number;
  private lng0: number;
  private kx: number;
  // Façades : x1, y1, x2, y2, h à la suite (Float64Array) ; grille : cellule -> indices de façades
  private fac: Float64Array;
  private grilleFac = new Map<number, number[]>();
  // Arbres : x, y, r, h
  private arb: Float64Array;
  private grilleArb = new Map<number, number[]>();
  private arbreHMax = 0;
  private arbreRMax = 0;
  // Bâtiments (contours en mètres) pour le dessin des ombres portées
  private contours: { h: number; pts: Float64Array; x0: number; y0: number; x1: number; y1: number }[] = [];

  constructor(data: DonneesOmbre, private cell = 25) {
    const bats = (data.bats ?? []).filter((b) => b.r?.length >= 2 && b.h > 0);
    const arbres = data.arbres ?? [];
    // Origine : moyenne des premiers sommets (centre approximatif des données)
    let sLat = 0, sLng = 0, n = 0;
    for (const b of bats) { sLng += b.r[0][0]; sLat += b.r[0][1]; n++; }
    for (const a of arbres) { sLng += a.lng; sLat += a.lat; n++; }
    this.lat0 = n ? sLat / n : 0;
    this.lng0 = n ? sLng / n : 0;
    this.kx = Math.cos((this.lat0 * Math.PI) / 180) * 111320;

    let nf = 0;
    for (const b of bats) nf += b.r.length - 1;
    this.fac = new Float64Array(nf * 5);
    let k = 0, hMax = 0, connus = 0;
    for (const b of bats) {
      if (b.h > hMax) hMax = b.h;
      if (b.s === 'h' || b.s === 'n') connus++;
      const pts = new Float64Array(b.r.length * 2);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      b.r.forEach(([lng, lat], i) => {
        const x = this.x(lng), y = this.y(lat);
        pts[i * 2] = x; pts[i * 2 + 1] = y;
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      });
      this.contours.push({ h: b.h, pts, x0, y0, x1, y1 });
      for (let i = 0; i < b.r.length - 1; i++) {
        const x1 = this.x(b.r[i][0]), y1 = this.y(b.r[i][1]);
        const x2 = this.x(b.r[i + 1][0]), y2 = this.y(b.r[i + 1][1]);
        const o = k * 5;
        this.fac[o] = x1; this.fac[o + 1] = y1; this.fac[o + 2] = x2; this.fac[o + 3] = y2; this.fac[o + 4] = b.h;
        this.insererSegment(this.grilleFac, k, x1, y1, x2, y2);
        k++;
      }
    }
    this.nbBatiments = bats.length;
    this.hMax = hMax;
    this.couverture = bats.length ? connus / bats.length : 0;

    this.arb = new Float64Array(arbres.length * 4);
    arbres.forEach((a, i) => {
      const x = this.x(a.lng), y = this.y(a.lat);
      const r = a.r > 0 ? a.r : 3;
      const h = a.h && a.h > 0 ? a.h : 6;
      this.arb[i * 4] = x; this.arb[i * 4 + 1] = y; this.arb[i * 4 + 2] = r; this.arb[i * 4 + 3] = h;
      if (h > this.arbreHMax) this.arbreHMax = h;
      if (r > this.arbreRMax) this.arbreRMax = r;
      this.ajouter(this.grilleArb, this.cle(Math.floor(x / this.cell), Math.floor(y / this.cell)), i);
    });
    this.nbArbres = arbres.length;
  }

  get vide(): boolean { return this.nbBatiments === 0 && this.nbArbres === 0; }

  /** Niveau d'ombre d'un point (voir OMBRE). Passer s = soleil(date, lat, lng) une fois par itinéraire. */
  niveau(p: LatLng, s: Soleil): number {
    if (s.altitude < ALTITUDE_MIN) return OMBRE.nuit;
    if (this.ombreBatiment(p, s)) return OMBRE.batiment;
    if (this.ombreArbre(p, s)) return OMBRE.arbre;
    return OMBRE.soleil;
  }

  ombreBatiment(p: LatLng, s: Soleil): boolean {
    if (!this.nbBatiments || s.altitude < ALTITUDE_MIN) return s.altitude < ALTITUDE_MIN;
    const px = this.x(p.lng), py = this.y(p.lat);
    const portee = Math.min(PORTEE_MAX, this.hMax / s.tanA);
    const vus = new Set<number>();
    let trouve = false;
    this.parcourir(px, py, s.ux, s.uy, portee, (c) => {
      const liste = this.grilleFac.get(c);
      if (!liste) return false;
      for (const k of liste) {
        if (vus.has(k)) continue;
        vus.add(k);
        const o = k * 5;
        if (coupe(this.fac[o] - px, this.fac[o + 1] - py, this.fac[o + 2] - px, this.fac[o + 3] - py, this.fac[o + 4], s)) {
          trouve = true;
          return true;
        }
      }
      return false;
    });
    return trouve;
  }

  /**
   * Ombre d'un arbre : le houppier est un disque de rayon r, porté à environ 60 % de la hauteur de l'arbre ;
   * son ombre au sol est ce disque décalé à l'opposé du soleil de (0,6 h) / tan(hauteur du soleil).
   * Approximation assumée (dossier, section 3.6).
   */
  ombreArbre(p: LatLng, s: Soleil): boolean {
    if (!this.nbArbres || s.altitude < ALTITUDE_MIN) return false;
    const px = this.x(p.lng), py = this.y(p.lat);
    const decalMax = Math.min(60, (0.6 * this.arbreHMax) / s.tanA);
    // L'arbre qui ombrage p se trouve entre p et p + u × décalage (côté soleil), à r près.
    let trouve = false;
    const vus = new Set<number>();
    this.parcourir(px, py, s.ux, s.uy, decalMax + this.arbreRMax, (c) => {
      const cx = this.cx(c), cy = this.cy(c);
      for (let dx = -1; dx <= 1 && !trouve; dx++) {
        for (let dy = -1; dy <= 1 && !trouve; dy++) {
          const liste = this.grilleArb.get(this.cle(cx + dx, cy + dy));
          if (!liste) continue;
          for (const i of liste) {
            if (vus.has(i)) continue;
            vus.add(i);
            const o = i * 4;
            const h = this.arb[o + 3], r = this.arb[o + 2];
            const d = Math.min(60, (0.6 * h) / s.tanA);
            const ox = this.arb[o] - s.ux * d, oy = this.arb[o + 1] - s.uy * d; // centre de l'ombre au sol
            if (Math.hypot(px - ox, py - oy) <= r) { trouve = true; break; }
          }
        }
      }
      return trouve;
    });
    return trouve;
  }

  /** Y a-t-il au moins une façade connue à moins de `rayon` mètres du point ? (voir RAYON_COUVERTURE) */
  couvert(p: LatLng, rayon = RAYON_COUVERTURE): boolean {
    if (!this.nbBatiments) return false;
    const px = this.x(p.lng), py = this.y(p.lat);
    const n = Math.ceil(rayon / this.cell);
    const ci = Math.floor(px / this.cell), cj = Math.floor(py / this.cell);
    for (let di = -n; di <= n; di++) {
      for (let dj = -n; dj <= n; dj++) {
        const liste = this.grilleFac.get(this.cle(ci + di, cj + dj));
        if (!liste) continue;
        for (const k of liste) {
          const o = k * 5;
          if (distSegment(px, py, this.fac[o], this.fac[o + 1], this.fac[o + 2], this.fac[o + 3]) <= rayon) return true;
        }
      }
    }
    return false;
  }

  /**
   * Ombres portées au sol, pour la carte : pour chaque bâtiment de la zone demandée, enveloppe convexe du contour
   * et du contour translaté à l'opposé du soleil de h / tan(hauteur). Approximation visuelle (bâtiments en L un peu
   * élargis) ; le score, lui, utilise le lancer de rayons exact.
   */
  ombresPortees(zone: { sud: number; ouest: number; nord: number; est: number }, s: Soleil): OmbresPortees {
    const out: OmbresPortees = { bats: [], arbres: [] };
    if (s.altitude < ALTITUDE_MIN) return out;
    const marge = PORTEE_MAX;
    const X0 = this.x(zone.ouest) - marge, X1 = this.x(zone.est) + marge;
    const Y0 = this.y(zone.sud) - marge, Y1 = this.y(zone.nord) + marge;
    for (const c of this.contours) {
      if (c.x1 < X0 || c.x0 > X1 || c.y1 < Y0 || c.y0 > Y1) continue;
      const L = Math.min(PORTEE_MAX, c.h / s.tanA);
      const dx = -s.ux * L, dy = -s.uy * L;
      const pts: [number, number][] = [];
      for (let i = 0; i < c.pts.length; i += 2) {
        pts.push([c.pts[i], c.pts[i + 1]], [c.pts[i] + dx, c.pts[i + 1] + dy]);
      }
      out.bats.push(enveloppe(pts).map(([x, y]) => [this.lat(y), this.lng(x)] as [number, number]));
    }
    for (let i = 0; i < this.nbArbres; i++) {
      const o = i * 4;
      const x = this.arb[o], y = this.arb[o + 1];
      if (x < X0 || x > X1 || y < Y0 || y > Y1) continue;
      const d = Math.min(60, (0.6 * this.arb[o + 3]) / s.tanA);
      out.arbres.push({ lat: this.lat(y - s.uy * d), lng: this.lng(x - s.ux * d), r: this.arb[o + 2] });
    }
    return out;
  }

  // ---------- Outils internes ----------

  private x(lng: number) { return (lng - this.lng0) * this.kx; }
  private y(lat: number) { return (lat - this.lat0) * KY; }
  private lng(x: number) { return this.lng0 + x / this.kx; }
  private lat(y: number) { return this.lat0 + y / KY; }
  // Clé de cellule : entiers signés empaquetés (zone < 50 km)
  private cle(i: number, j: number) { return (i + 32768) * 65536 + (j + 32768); }
  private cx(c: number) { return Math.floor(c / 65536) - 32768; }
  private cy(c: number) { return (c % 65536) - 32768; }

  private ajouter(g: Map<number, number[]>, c: number, v: number) {
    const l = g.get(c);
    if (l) l.push(v); else g.set(c, [v]);
  }

  private insererSegment(g: Map<number, number[]>, k: number, x1: number, y1: number, x2: number, y2: number) {
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len === 0) { this.ajouter(g, this.cle(Math.floor(x1 / this.cell), Math.floor(y1 / this.cell)), k); return; }
    const deja = new Set<number>();
    this.parcourir(x1, y1, dx / len, dy / len, len, (c) => {
      if (!deja.has(c)) { deja.add(c); this.ajouter(g, c, k); }
      return false;
    });
  }

  /**
   * Parcourt, dans l'ordre, toutes les cellules traversées par le segment partant de (x, y), de direction
   * unitaire (ux, uy) et de longueur len (algorithme d'Amanatides et Woo). S'arrête si visite renvoie true.
   */
  private parcourir(x: number, y: number, ux: number, uy: number, len: number, visite: (c: number) => boolean) {
    const s = this.cell;
    let i = Math.floor(x / s), j = Math.floor(y / s);
    const stepI = ux > 0 ? 1 : ux < 0 ? -1 : 0;
    const stepJ = uy > 0 ? 1 : uy < 0 ? -1 : 0;
    const tDeltaX = stepI ? Math.abs(s / ux) : Infinity;
    const tDeltaY = stepJ ? Math.abs(s / uy) : Infinity;
    let tMaxX = stepI > 0 ? ((i + 1) * s - x) / ux : stepI < 0 ? (i * s - x) / ux : Infinity;
    let tMaxY = stepJ > 0 ? ((j + 1) * s - y) / uy : stepJ < 0 ? (j * s - y) / uy : Infinity;
    for (let n = 0; n < 10000; n++) {
      if (visite(this.cle(i, j))) return;
      if (tMaxX < tMaxY) {
        if (tMaxX > len) return;
        i += stepI; tMaxX += tDeltaX;
      } else {
        if (tMaxY > len) return;
        j += stepJ; tMaxY += tDeltaY;
      }
    }
  }
}

/** Distance (m) du point (px, py) au segment [(ax, ay), (bx, by)]. */
function distSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(ax + t * dx - px, ay + t * dy - py);
}

/** Enveloppe convexe (algorithme d'Andrew), sens trigonométrique. */
function enveloppe(points: [number, number][]): [number, number][] {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const bas: [number, number][] = [];
  for (const q of p) {
    while (bas.length >= 2 && cross(bas[bas.length - 2], bas[bas.length - 1], q) <= 0) bas.pop();
    bas.push(q);
  }
  const haut: [number, number][] = [];
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (haut.length >= 2 && cross(haut[haut.length - 2], haut[haut.length - 1], q) <= 0) haut.pop();
    haut.push(q);
  }
  return bas.slice(0, -1).concat(haut.slice(0, -1));
}
