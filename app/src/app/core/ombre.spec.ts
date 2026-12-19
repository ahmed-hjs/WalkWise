import * as SunCalc from 'suncalc';

import type { Candidate } from './itinerary.service';
import { ItineraryService, dateAt } from './itinerary.service';
import type { Arbre, Bat } from './ombre';
import { ALTITUDE_MIN, IndexOmbre, OMBRE, ombrePoint, soleil } from './ombre';

// Point de référence : Sup'Com, Technopôle d'El Ghazala
const P = { lat: 36.8908, lng: 10.1833 };
const KX = Math.cos((P.lat * Math.PI) / 180) * 111320;
const KY = 110540;
/** Point situé à (est, nord) mètres de P. */
const at = (e: number, n: number) => ({ lat: P.lat + n / KY, lng: P.lng + e / KX });
/** Bâtiment rectangulaire de hauteur h, coins (e1, n1) et (e2, n2) en mètres autour de P. */
const rect = (e1: number, n1: number, e2: number, n2: number, h: number): Bat => {
  const c = [at(e1, n1), at(e2, n1), at(e2, n2), at(e1, n2), at(e1, n1)];
  return { h, s: 'h', r: c.map((q) => [q.lng, q.lat] as [number, number]) };
};
const index = (bats: Bat[], arbres: Arbre[] = []) => new IndexOmbre({ v: 1, bats, arbres });

// Midi solaire le 21 décembre 2026 (soleil plein sud, ~29,7° de hauteur à Tunis)
const midiHiver = SunCalc.getTimes(new Date('2026-12-21T12:00:00Z'), P.lat, P.lng).solarNoon;
// Matin et après-midi du même jour (heure de Tunis = UTC+1)
const matin = new Date('2026-12-21T08:00:00Z');   // 9 h : soleil au sud-est, bas
const aprem = new Date('2026-12-21T14:00:00Z');   // 15 h : soleil au sud-ouest
const nuit = new Date('2026-12-21T20:00:00Z');    // 21 h

describe('soleil (SunCalc)', () => {
  it('donne un soleil plein sud à ~29,7° au midi solaire d’hiver', () => {
    const s = soleil(midiHiver, P.lat, P.lng);
    expect(Math.abs(s.azimuth)).toBeLessThan(0.02);
    expect((s.altitude * 180) / Math.PI).toBeCloseTo(90 - P.lat - 23.44, 0);
    // Direction vers le soleil : vers le sud (uy < 0)
    expect(s.uy).toBeCloseTo(-1, 3);
  });

  it('place le soleil à l’est le matin et à l’ouest l’après-midi', () => {
    expect(soleil(matin, P.lat, P.lng).ux).toBeGreaterThan(0.3);
    expect(soleil(aprem, P.lat, P.lng).ux).toBeLessThan(-0.3);
  });

  it('considère le soleil couché la nuit', () => {
    expect(soleil(nuit, P.lat, P.lng).altitude).toBeLessThan(ALTITUDE_MIN);
  });
});

describe('ombrePoint (version directe du dossier)', () => {
  it('mur haut au sud, soleil d’hiver à midi : ombre', () => {
    // Façade à 10 m au sud ; il faut h > 10 × tan(29,7°) ≈ 5,7 m
    expect(ombrePoint(P, midiHiver, [rect(-30, -20, 30, -10, 20)])).toBe(true);
  });

  it('mur trop bas au sud : soleil', () => {
    expect(ombrePoint(P, midiHiver, [rect(-30, -20, 30, -10, 3)])).toBe(false);
  });

  it('mur au nord : soleil (le soleil vient du sud)', () => {
    expect(ombrePoint(P, midiHiver, [rect(-30, 10, 30, 20, 30)])).toBe(false);
  });

  it('nuit : ombre', () => {
    expect(ombrePoint(P, nuit, [])).toBe(true);
  });
});

describe('IndexOmbre', () => {
  // Long bâtiment de 15 m de haut, 10 m à l'est du point (orienté nord-sud)
  const est = rect(10, -80, 25, 80, 15);

  it('donne un résultat différent à 9 h et à 15 h (bâtiment à l’est)', () => {
    const idx = index([est]);
    expect(idx.niveau(P, soleil(matin, P.lat, P.lng))).toBe(OMBRE.batiment);
    expect(idx.niveau(P, soleil(aprem, P.lat, P.lng))).toBe(OMBRE.soleil);
  });

  it('renvoie le niveau « nuit » quand le soleil est couché', () => {
    expect(index([est]).niveau(P, soleil(nuit, P.lat, P.lng))).toBe(OMBRE.nuit);
  });

  it('calcule la couverture des hauteurs connues', () => {
    const idx = index([{ ...est, s: 'h' }, { ...est, s: 'n' }, { ...est, s: 'd' }, { ...est, s: 'd' }]);
    expect(idx.couverture).toBeCloseTo(0.5, 5);
    expect(idx.hMax).toBe(15);
  });

  it('ignore les bâtiments trop loin pour faire de l’ombre', () => {
    // Mur de 6 m à 100 m au sud : ombre portée ≈ 6 / 0,57 ≈ 10,5 m seulement
    expect(index([rect(-50, -110, 50, -100, 6)]).ombreBatiment(P, soleil(midiHiver, P.lat, P.lng))).toBe(false);
  });

  it('donne le même résultat que la version directe (bâtiments et heures aléatoires)', () => {
    let seed = 42;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const bats: Bat[] = [];
    for (let i = 0; i < 300; i++) {
      const e = (rnd() - 0.5) * 1200, n = (rnd() - 0.5) * 1200;
      const w = 8 + rnd() * 40, d = 8 + rnd() * 40;
      bats.push(rect(e, n, e + w, n + d, 3 + rnd() * 30));
    }
    const idx = index(bats);
    let desaccords = 0, ombres = 0;
    for (let k = 0; k < 400; k++) {
      const p = at((rnd() - 0.5) * 1000, (rnd() - 0.5) * 1000);
      const quand = new Date(Date.UTC(2026, Math.floor(rnd() * 12), 1 + Math.floor(rnd() * 27), 6 + Math.floor(rnd() * 11), Math.floor(rnd() * 60)));
      const s = soleil(quand, p.lat, p.lng);
      if (s.altitude < ALTITUDE_MIN) continue;
      // La version directe n'a pas de portée maximale : on ne compare que les cas où elle ne joue pas
      if (idx.hMax / s.tanA > 250) continue;
      const direct = ombrePoint(p, quand, bats);
      if (direct) ombres++;
      if (direct !== idx.ombreBatiment(p, s)) desaccords++;
    }
    expect(ombres).toBeGreaterThan(10); // le test couvre bien des cas d'ombre
    expect(desaccords).toBe(0);
  });
});

describe('couverture et ombres portées', () => {
  it('couvert() : vrai près d’un bâtiment, faux au-delà de 60 m', () => {
    const idx = index([rect(10, -10, 30, 10, 9)]);
    expect(idx.couvert(P)).toBe(true);
    expect(idx.couvert(at(-55, 0))).toBe(false);
    expect(idx.couvert(at(-45, 0))).toBe(true);
  });

  it('ombresPortees() : ombre allongée vers le nord à midi en hiver', () => {
    const idx = index([rect(-10, -10, 10, 10, 9)]);
    const o = idx.ombresPortees({ sud: P.lat - 0.001, ouest: P.lng - 0.001, nord: P.lat + 0.001, est: P.lng + 0.001 }, soleil(midiHiver, P.lat, P.lng));
    expect(o.bats.length).toBe(1);
    const nords = o.bats[0].map(([lat]) => (lat - P.lat) * KY);
    // Toit à 10 m + ombre de 9 / tan(29,7°) ≈ 15,8 m
    expect(Math.max(...nords)).toBeGreaterThan(24);
    expect(Math.max(...nords)).toBeLessThan(28);
    expect(Math.min(...nords)).toBeCloseTo(-10, 0);
  });

  it('ombresPortees() : rien la nuit', () => {
    const idx = index([rect(-10, -10, 10, 10, 9)]);
    expect(idx.ombresPortees({ sud: 36, ouest: 10, nord: 37, est: 11 }, soleil(nuit, P.lat, P.lng)).bats.length).toBe(0);
  });
});

describe('ombre des arbres', () => {
  it('ombre au nord de l’arbre à midi en hiver, pas au sud', () => {
    // Arbre de 6 m, houppier de 3 m de rayon ; ombre décalée vers le nord de 0,6 × 6 / tan(29,7°) ≈ 6,3 m
    const arbre = { ...at(0, 0), r: 3, h: 6 };
    const idx = index([], [arbre]);
    const s = soleil(midiHiver, P.lat, P.lng);
    expect(idx.niveau(at(0, 6), s)).toBe(OMBRE.arbre);
    expect(idx.niveau(at(0, -5), s)).toBe(OMBRE.soleil);
    expect(idx.niveau(at(8, 6), s)).toBe(OMBRE.soleil);
  });

  it('un bâtiment l’emporte sur un arbre', () => {
    const idx = index([rect(-30, -20, 30, -10, 20)], [{ ...at(0, -6), r: 3, h: 6 }]);
    expect(idx.niveau(P, soleil(midiHiver, P.lat, P.lng))).toBe(OMBRE.batiment);
  });
});

describe('ItineraryService.evaluate avec les bâtiments', () => {
  const svc = new ItineraryService();
  // Rue nord-sud de 200 m longeant un bâtiment de 15 m situé à l'est
  const rue: Candidate = { id: 'rue', coords: [at(0, -100), at(0, 100)], distance: 200, duration: 148 };
  const ctx = (date: Date) => ({
    zones: [], points: [], floods: [], hour: date.getHours(), mode: 'normal' as const, date,
    ombre: index([rect(8, -120, 25, 120, 15)]),
  });

  it('rue à l’ombre le matin, au soleil l’après-midi', () => {
    const m = svc.evaluate(rue, ctx(matin));
    const a = svc.evaluate(rue, ctx(aprem));
    expect(m.shade).toBeGreaterThan(0.85);
    expect(a.shade).toBeLessThan(0.05);
    expect(m.score).toBeGreaterThan(a.score);
  });

  it('durée selon l’allure de l’utilisateur (Préférences)', () => {
    expect(svc.evaluate(rue, ctx(matin)).duration).toBe(148);
    expect(svc.evaluate(rue, { ...ctx(matin), speed: 1 }).duration).toBe(200);
    expect(svc.evaluate(rue, { ...ctx(matin), speed: 2 }).duration).toBe(100);
  });

  it('utilise l’estimation horaire sans données de bâtiments', () => {
    const e = svc.evaluate(rue, { ...ctx(matin), ombre: null, hour: 13 });
    expect(e.shade).toBe(0); // ambientShade(13) = 0
  });

  it('indique la source du calcul et le ciel couvert dans le plan', () => {
    const plan = svc.choose([rue], { ...ctx(matin), cloud: 90 });
    expect(plan.source).toBe('calcul');
    expect(plan.overcast).toBe(true);
    expect(svc.choose([rue], { ...ctx(matin), ombre: null }).source).toBe('estimation');
  });

  it('repasse en estimation là où aucun bâtiment n’est connu (trou dans les données)', () => {
    // Rue de 400 m : la moitié nord longe le bâtiment, la moitié sud est à plus de 60 m de tout bâtiment connu
    const longue: Candidate = { id: 'l', coords: [at(0, -300), at(0, 100)], distance: 400, duration: 296 };
    const c = { ...ctx(matin), ombre: index([rect(8, -20, 25, 120, 15)]) };
    const e = svc.evaluate(longue, c);
    expect(e.calc).toBeGreaterThan(0.25);
    expect(e.calc).toBeLessThan(0.75);
    // Sans bâtiment connu, le tronçon sud n'est pas compté « plein soleil » : il prend l'estimation horaire
    expect(svc.evaluate(longue, { ...c, ombre: index([rect(5000, 5000, 5020, 5020, 10)]) }).calc).toBe(0);
  });

  it('après le coucher du soleil : pas de score, le plus court est recommandé', () => {
    const plan = svc.choose([rue, { ...rue, id: 'long', duration: 400 }], ctx(nuit));
    expect(plan.night).toBe(true);
    expect(plan.short.night).toBe(true);
    expect(plan.recommended).toBe('short');
    expect(plan.overcast).toBe(false);
  });

  it('dateAt place l’heure choisie sur la date du jour', () => {
    const d = dateAt(15, new Date(2026, 11, 21, 9, 30));
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()]).toEqual([2026, 11, 21, 15, 0]);
  });
});
