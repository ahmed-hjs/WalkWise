import { RouteTracker, cap, fmtDistance, stepsFromGeometry, stepsFromOrs } from './navigation';

const P = { lat: 36.8908, lng: 10.1833 };
const KX = Math.cos((P.lat * Math.PI) / 180) * 111320;
const KY = 110540;
const at = (e: number, n: number) => ({ lat: P.lat + n / KY, lng: P.lng + e / KX });
// Tracé en L : 200 m vers le nord, puis 100 m vers l'est (virage à droite)
const L_ROUTE = [at(0, 0), at(0, 100), at(0, 200), at(50, 200), at(100, 200)];

describe('navigation : instructions', () => {
  it('déduit départ, virage à droite et arrivée d’un tracé en L', () => {
    const s = stepsFromGeometry(L_ROUTE);
    expect(s.map((x) => x.manoeuvre)).toEqual(['depart', 'right', 'arrive']);
    expect(s[0].text).toBe('Partez vers le nord');
    expect(s[1].text).toBe('Tournez à droite');
    expect(s[1].at).toBe(2);
  });

  it('ignore les petits changements de cap', () => {
    const presqueDroit = [at(0, 0), at(5, 100), at(0, 200)];
    expect(stepsFromGeometry(presqueDroit).map((x) => x.manoeuvre)).toEqual(['depart', 'arrive']);
  });

  it('cap : nord 0°, est 90°', () => {
    expect(cap(at(0, 0), at(0, 100))).toBeCloseTo(0, 0);
    expect(cap(at(0, 0), at(100, 0))).toBeCloseTo(90, 0);
  });

  it('étapes ORS : garde seulement la dernière arrivée (passage par une zone d’ombre)', () => {
    const s = stepsFromOrs([
      { steps: [{ type: 11, instruction: 'Départ', way_points: [0, 3] }, { type: 10, instruction: 'Arrivée intermédiaire', way_points: [3, 3] }] },
      { steps: [{ type: 11, instruction: 'Départ 2', way_points: [3, 5] }, { type: 0, instruction: 'Tournez à gauche sur Rue X', name: 'Rue X', way_points: [5, 8] }, { type: 10, instruction: 'Arrivée', way_points: [8, 8] }] },
    ]);
    expect(s.map((x) => x.text)).toEqual(['Départ', 'Tournez à gauche sur Rue X', 'Arrivée']);
    expect(s[1].manoeuvre).toBe('left');
    expect(s[1].name).toBe('Rue X');
  });
});

describe('navigation : suivi de la position', () => {
  const t = new RouteTracker(L_ROUTE, stepsFromGeometry(L_ROUTE));

  it('calcule la progression, la distance restante et la prochaine instruction', () => {
    const s = t.locate(at(3, 50)); // 3 m à côté du tracé, 50 m après le départ
    expect(s.offRoute).toBe(false);
    expect(s.progress).toBeCloseTo(50, -1);
    expect(s.remaining).toBeCloseTo(250, -1);
    expect(s.next?.manoeuvre).toBe('right');
    expect(s.distToNext).toBeCloseTo(150, -1);
  });

  it('passe à l’instruction suivante après le virage', () => {
    const s = t.locate(at(40, 201));
    expect(s.next?.manoeuvre).toBe('arrive');
    expect(s.remaining).toBeCloseTo(60, -1);
  });

  it('détecte un écart de plus de 40 m', () => {
    expect(t.locate(at(-80, 120)).offRoute).toBe(true);
  });

  it('détecte l’arrivée', () => {
    expect(t.locate(at(95, 200)).arrived).toBe(true);
  });

  it('pointAt : point à une distance donnée du départ', () => {
    const p = t.pointAt(250);
    expect((p.lng - P.lng) * KX).toBeCloseTo(50, -1); // conversions degrés-mètres légèrement différentes
    expect((p.lat - P.lat) * KY).toBeCloseTo(200, 0);
  });

  it('fmtDistance', () => {
    expect(fmtDistance(123)).toBe('120 m');
    expect(fmtDistance(1234)).toBe('1,2 km');
  });
});
