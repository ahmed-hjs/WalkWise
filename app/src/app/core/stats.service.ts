import { EnvironmentInjector, Injectable, inject, runInInjectionContext } from '@angular/core';
import { Firestore, collection, collectionGroup, getDocs, query, where } from '@angular/fire/firestore';
import { COLLECTIONS, Signalement, Vote } from './models';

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

type ReportLite = Pick<Signalement, 'expiresAt' | 'confirmations'>;
type VoteLite = Pick<Vote, 'value'>;

/** Calcul pur (testé à part) à partir des documents lus dans Firestore. */
export function calculerStats(reports: ReportLite[], votes: VoteLite[], now = Date.now()): ProfilStats {
  return {
    publies: reports.length,
    actifs: reports.filter((r) => r.expiresAt && r.expiresAt.toMillis() > now).length,
    confirmationsRecues: reports.reduce((n, r) => n + Math.max(0, r.confirmations ?? 0), 0),
    confirmationsDonnees: votes.filter((v) => v.value === 'confirm').length,
    infirmationsDonnees: votes.filter((v) => v.value === 'infirm').length,
  };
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
   */
  async load(uid: string): Promise<ProfilStats> {
    const [reports, votes] = await Promise.all([
      this.run(() => getDocs(query(collection(this.fs, COLLECTIONS.signalements), where('authorId', '==', uid)))),
      this.run(() => getDocs(query(collectionGroup(this.fs, 'votes'), where('uid', '==', uid)))),
    ]);
    return calculerStats(
      reports.docs.map((d) => d.data() as ReportLite),
      votes.docs.map((d) => d.data() as VoteLite),
    );
  }
}
