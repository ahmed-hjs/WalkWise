import { EnvironmentInjector, Injectable, inject, runInInjectionContext } from '@angular/core';
import { Firestore, doc, serverTimestamp, updateDoc } from '@angular/fire/firestore';
import { COLLECTIONS } from './models';

/** Ce que l'admin peut modifier sur une zone d'ombre existante. */
export interface ZoneEdition {
  nom: string;
  rayon: number; // mètres
  score: number; // 0-100
  lat: number;
  lng: number;
}

/** Mêmes bornes que validZone() dans firestore.rules (sinon la base refuse l'enregistrement). */
export const ZONE_LIMITES = { nomMax: 80, rayonMin: 10, rayonMax: 500, scoreMin: 0, scoreMax: 100 } as const;

/** Nettoie la saisie : nom sans espaces autour, rayon et score entiers, coordonnées à 6 décimales (~10 cm). */
export function normaliserZone(z: ZoneEdition): ZoneEdition {
  return {
    nom: z.nom.trim(),
    rayon: Math.round(z.rayon),
    score: Math.round(z.score),
    lat: Number(z.lat.toFixed(6)),
    lng: Number(z.lng.toFixed(6)),
  };
}

/** Message d'erreur à afficher, ou null si la zone peut être enregistrée. */
export function validerZone(z: ZoneEdition): string | null {
  const n = normaliserZone(z);
  if (!n.nom) return 'Donne un nom à cette zone.';
  if (n.nom.length > ZONE_LIMITES.nomMax) return `Nom trop long (${ZONE_LIMITES.nomMax} caractères au plus).`;
  if (!Number.isFinite(n.rayon) || n.rayon < ZONE_LIMITES.rayonMin || n.rayon > ZONE_LIMITES.rayonMax)
    return `Rayon entre ${ZONE_LIMITES.rayonMin} et ${ZONE_LIMITES.rayonMax} m.`;
  if (!Number.isFinite(n.score) || n.score < ZONE_LIMITES.scoreMin || n.score > ZONE_LIMITES.scoreMax)
    return 'Score d’ombre entre 0 et 100.';
  if (!Number.isFinite(n.lat) || !Number.isFinite(n.lng) || Math.abs(n.lat) > 90 || Math.abs(n.lng) > 180)
    return 'Position invalide.';
  return null;
}

/** Modification des zones d'ombre par l'admin (les règles Firestore réservent l'écriture aux admins). */
@Injectable({ providedIn: 'root' })
export class ZonesService {
  private readonly fs = inject(Firestore);
  private readonly injector = inject(EnvironmentInjector);

  async modifier(id: string, z: ZoneEdition): Promise<void> {
    const err = validerZone(z);
    if (err) throw new Error(err);
    const n = normaliserZone(z);
    await runInInjectionContext(this.injector, () =>
      updateDoc(doc(this.fs, COLLECTIONS.zonesOmbre, id), {
        nom: n.nom, rayon: n.rayon, score: n.score, lat: n.lat, lng: n.lng,
        // Une zone retouchée par l'admin n'est plus une donnée d'exemple
        exemple: false, source: 'manuel', updatedAt: serverTimestamp(),
      }),
    );
  }
}
