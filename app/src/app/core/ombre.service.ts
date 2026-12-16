import { Injectable, signal } from '@angular/core';

import type { DonneesOmbre} from './ombre';
import { IndexOmbre } from './ombre';

/**
 * Charge une fois les bâtiments et arbres embarqués (assets/ombre/batiments.json, produit par
 * scripts/extraire-batiments.mjs) et construit l'index d'ombre. Aucun appel réseau externe :
 * le fichier fait partie de l'app (forfait data limité de la persona).
 * Si le fichier est absent, index() reste null et le score d'ombre utilise l'estimation horaire (repli).
 */
@Injectable({ providedIn: 'root' })
export class OmbreService {
  readonly index = signal<IndexOmbre | null>(null);
  readonly etat = signal<'inconnu' | 'charge' | 'absent'>('inconnu');
  /** Mention des sources des données (à afficher sur la carte), ex. « © contributeurs OpenStreetMap, Overture Maps Foundation ». */
  readonly source = signal('');
  private enCours: Promise<IndexOmbre | null> | null = null;

  charger(): Promise<IndexOmbre | null> {
    if (!this.enCours) this.enCours = this.lire();
    return this.enCours;
  }

  private async lire(): Promise<IndexOmbre | null> {
    try {
      const res = await fetch('assets/ombre/batiments.json');
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as DonneesOmbre;
      const idx = new IndexOmbre(data);
      if (idx.vide) throw new Error('fichier vide');
      this.index.set(idx);
      this.source.set(data.source ?? '');
      this.etat.set('charge');
      console.info(`Ombre : ${idx.nbBatiments} bâtiments (hauteur connue ${Math.round(idx.couverture * 100)} %), ${idx.nbArbres} arbres`);
      return idx;
    } catch (e) {
      console.info('Ombre : pas de données bâtiments (assets/ombre/batiments.json), estimation horaire utilisée.', e);
      this.etat.set('absent');
      return null;
    }
  }
}
