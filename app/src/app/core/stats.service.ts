import { EnvironmentInjector, Injectable, inject, runInInjectionContext } from '@angular/core';
import { Firestore, collection, collectionGroup, getDocsFromServer, query, where } from '@angular/fire/firestore';
import { COLLECTIONS, REPORT_REMOVE_AT, ReportType, Signalement, VerifInfo, Vote } from './models';

/** Statistiques affichées dans le Profil. */
export interface ProfilStats {
  /** Signalements publiés par l'utilisateur (actifs et expirés). */
  publies: number;
  /** Parmi eux, ceux encore visibles sur la carte. */
  actifs: number;
  /** Confirmations reçues des autres sur ses signalements. */
  confirmationsRecues: number;
  /** Confirmations données aux signalements des autres. */
  confirmationsDonnees: number;
  /** Infirmations données aux signalements des autres. */
  infirmationsDonnees: number;
}

type ReportLite = Pick<Signalement, 'expiresAt' | 'confirmations' | 'infirmations'>;
type VoteLite = Pick<Vote, 'value'>;

/** actif = visible sur la carte ; retire = infirmé par 3 personnes ; expire = durée de validité dépassée. */
export type StatutSignalement = 'actif' | 'retire' | 'expire';

/** Un signalement de l'utilisateur, tel qu'affiché dans « Mes signalements ». */
export interface MonSignalement {
  id: string;
  type: ReportType;
  lat: number;
  lng: number;
  createdAt: number; // ms
  expiresAt: number; // ms
  confirmations: number;
  infirmations: number;
  verif?: VerifInfo;
  statut: StatutSignalement;
}

export function statutSignalement(
  s: Pick<Signalement, 'expiresAt' | 'infirmations'>,
  now = Date.now(),
): StatutSignalement {
  if (!s.expiresAt || s.expiresAt.toMillis() <= now) return 'expire';
  if ((s.infirmations ?? 0) >= REPORT_REMOVE_AT) return 'retire';
  return 'actif';
}

/** Documents Firestore -> liste affichable, les plus récents d'abord (tri ici : pas d'index composite à créer). */
export function versMesSignalements(docs: (Signalement & { id: string })[], now = Date.now()): MonSignalement[] {
  return docs
    .filter((s) => typeof s.lat === 'number' && typeof s.lng === 'number')
    .map((s) => ({
      id: s.id,
      type: s.type,
      lat: s.lat,
      lng: s.lng,
      createdAt: s.createdAt?.toMillis?.() ?? 0,
      expiresAt: s.expiresAt?.toMillis?.() ?? 0,
      confirmations: Math.max(0, s.confirmations ?? 0),
      infirmations: Math.max(0, s.infirmations ?? 0),
      verif: s.verif,
      statut: statutSignalement(s, now),
    }))
    .sort((a, b) => b.createdAt - a.createdAt);
}

export type FiltreMesSignalements = 'tous' | 'actifs' | 'termines';

/** Filtre de « Mes signalements » : actifs (sur la carte) ou terminés (expirés ou retirés). */
export function filtrerMesSignalements(l: MonSignalement[], f: FiltreMesSignalements): MonSignalement[] {
  if (f === 'actifs') return l.filter((s) => s.statut === 'actif');
  if (f === 'termines') return l.filter((s) => s.statut !== 'actif');
  return l;
}

/** Tout ce que le Profil affiche, lu en une fois. */
export interface ProfilDonnees {
  stats: ProfilStats;
  signalements: MonSignalement[];
}

/** Calcul pur (testé à part) à partir des documents lus dans Firestore. */
export function calculerStats(reports: ReportLite[], votes: VoteLite[], now = Date.now()): ProfilStats {
  return {
    publies: reports.length,
    actifs: reports.filter((r) => statutSignalement(r, now) === 'actif').length,
    confirmationsRecues: reports.reduce((n, r) => n + Math.max(0, r.confirmations ?? 0), 0),
    confirmationsDonnees: votes.filter((v) => v.value === 'confirm').length,
    infirmationsDonnees: votes.filter((v) => v.value === 'infirm').length,
  };
}

/** Aucun signalement ni vote : le Profil affiche une invitation plutôt qu'une grille de zéros. */
export function estNouveau(s: ProfilStats): boolean {
  return s.publies === 0 && s.confirmationsDonnees === 0 && s.infirmationsDonnees === 0;
}

@Injectable({ providedIn: 'root' })
export class StatsService {
  private readonly fs = inject(Firestore);
  private readonly injector = inject(EnvironmentInjector);

  private run<T>(fn: () => T): T {
    return runInInjectionContext(this.injector, fn);
  }

  /**
   * Deux lectures : les signalements de l'utilisateur (authorId) et tous ses votes
   * (requête « collection group » sur votes, champ uid ; voir firestore.rules et firestore.indexes.json).
   * Lecture forcée depuis le serveur : hors ligne, une erreur plutôt qu'un cache vide affiché comme « 0 ».
   */
  async load(uid: string): Promise<ProfilDonnees> {
    const [reports, votes] = await Promise.all([
      this.run(() => getDocsFromServer(query(collection(this.fs, COLLECTIONS.signalements), where('authorId', '==', uid)))),
      this.run(() => getDocsFromServer(query(collectionGroup(this.fs, 'votes'), where('uid', '==', uid)))),
    ]);
    const docs = reports.docs.map((d) => ({ ...(d.data() as Signalement), id: d.id }));
    return {
      stats: calculerStats(docs, votes.docs.map((d) => d.data() as VoteLite)),
      signalements: versMesSignalements(docs),
    };
  }
}
