import { describe, expect, it } from 'vitest';
import type { Candidate } from './itinerary.service';
import { ItineraryService, polygonesAEviter } from './itinerary.service';

// Repère local en mètres autour du Technopôle
const P = { lat: 36.8908, lng: 10.1833 };
const KY = 111_320;
const KX = 111_320 * Math.cos((P.lat * Math.PI) / 180);
const at = (e: number, n: number) => ({ lat: P.lat + n / KY, lng: P.lng + e / KX });

// Deux tracés de A à B : le direct passe par une zone de boue, le détour l'évite (un peu plus long)
const direct: Candidate = { id: 'direct', coords: [at(0, 0), at(300, 0)], distance: 300, duration: 220 };
const detour: Candidate = { id: 'detour', coords: [at(0, 0), at(150, 60), at(300, 0)], distance: 325, duration: 240 };
const boue = { lat: at(150, 0).lat, lng: at(150, 0).lng, rayon: 20 };
const ctx = (mode: 'normal' | 'pluie') => ({
  zones: [], points: [], floods: [], hour: 13, mode, date: new Date(2026, 11, 21, 13), zonesPluie: [boue],
});

describe('zones de pluie dans le choix de l’itinéraire', () => {
  const svc = new ItineraryService();

  it('compte les zones de boue traversées', () => {
    expect(svc.evaluate(direct, ctx('pluie')).boue).toBe(1);
    expect(svc.evaluate(detour, ctx('pluie')).boue).toBe(0);
  });

  it('par temps de pluie : le tracé qui évite la boue est choisi et recommandé', () => {
    const p = svc.choose([direct, detour], ctx('pluie'));
    expect(p.best.id).toBe('detour');
    expect(p.recommended).toBe('best');
  });

  it('par temps sec : la boue n’influence pas le choix', () => {
    const avec = svc.choose([direct, detour], ctx('normal'));
    const sans = svc.choose([direct, detour], { ...ctx('normal'), zonesPluie: [] });
    expect(avec.short.id).toBe('direct');
    expect(avec.best.id).toBe(sans.best.id);
    expect(avec.recommended).toBe(sans.recommended);
  });

  it('un signalement « inondation » compte comme une zone à risque', () => {
    const f = { ...ctx('pluie'), zonesPluie: [], floods: [{ lat: boue.lat, lng: boue.lng, type: 'inondation' } as never] };
    expect(svc.evaluate(direct, f).risque).toBe(1);
  });
});

describe('polygonesAEviter (OpenRouteService)', () => {
  it('cercle -> polygone fermé à 12 côtés, en [lng, lat]', () => {
    const g = polygonesAEviter([boue], at(0, 0), at(300, 0));
    expect(g?.type).toBe('MultiPolygon');
    const ring = g!.coordinates[0][0];
    expect(ring).toHaveLength(13);
    expect(ring[0]).toEqual(ring[12]);
    expect(ring[0][0]).toBeCloseTo(boue.lng, 2);
  });

  it('ignore les zones loin du trajet et celles qui contiennent le départ ou l’arrivée', () => {
    expect(polygonesAEviter([{ ...at(0, 2000), rayon: 20 }], at(0, 0), at(300, 0))).toBeNull();
    expect(polygonesAEviter([{ ...at(5, 0), rayon: 20 }], at(0, 0), at(300, 0))).toBeNull();
  });
});
