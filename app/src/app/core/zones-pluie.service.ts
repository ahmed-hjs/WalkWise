import { EnvironmentInjector, Injectable, inject, runInInjectionContext } from '@angular/core';
import { Firestore, addDoc, collection, deleteDoc, doc, serverTimestamp } from '@angular/fire/firestore';
import { COLLECTIONS, ZonePluie } from './models';

/** Mêmes bornes que validZonePluie() dans firestore.rules. */
export const ZONE_PLUIE_LIMITES = { nomMax: 80, rayonMin: 5, rayonMax: 200 } as const;

export type ZonePluieSaisie = Pick<ZonePluie, 'nom' | 'lat' | 'lng' | 'rayon'>;

/** Message d'erreur à afficher, ou null si la zone peut être enregistrée. */
export function validerZonePluie(z: ZonePluieSaisie): string | null {
  const nom = (z.nom ?? '').trim();
  if (!nom) return 'Donne un nom à cette zone.';
  if (nom.length > ZONE_PLUIE_LIMITES.nomMax) return `Nom trop long (${ZONE_PLUIE_LIMITES.nomMax} caractères au plus).`;
  const r = Math.round(z.rayon);
  if (!Number.isFinite(r) || r < ZONE_PLUIE_LIMITES.rayonMin || r > ZONE_PLUIE_LIMITES.rayonMax)
    return `Rayon entre ${ZONE_PLUIE_LIMITES.rayonMin} et ${ZONE_PLUIE_LIMITES.rayonMax} m.`;
  if (!Number.isFinite(z.lat) || !Number.isFinite(z.lng) || Math.abs(z.lat) > 90 || Math.abs(z.lng) > 180)
    return 'Position invalide.';
  return null;
}

/** Ajout et suppression des zones de pluie par l'admin (les règles Firestore réservent l'écriture aux admins). */
@Injectable({ providedIn: 'root' })
export class ZonesPluieService {
  private readonly fs = inject(Firestore);
  private readonly injector = inject(EnvironmentInjector);

  async ajouter(z: ZonePluieSaisie): Promise<string> {
    const err = validerZonePluie(z);
    if (err) throw new Error(err);
    const ref = await runInInjectionContext(this.injector, () =>
      addDoc(collection(this.fs, COLLECTIONS.zonesPluie), {
        nom: z.nom.trim(), lat: Number(z.lat.toFixed(6)), lng: Number(z.lng.toFixed(6)),
        rayon: Math.round(z.rayon), source: 'manuel', updatedAt: serverTimestamp(),
      }),
    );
    return ref.id;
  }

  async supprimer(id: string): Promise<void> {
    await runInInjectionContext(this.injector, () => deleteDoc(doc(this.fs, COLLECTIONS.zonesPluie, id)));
  }
}
