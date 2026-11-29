import { Timestamp } from '@angular/fire/firestore';

// Collections Firestore (doivent correspondre à firestore.rules)
export const COLLECTIONS = {
  signalements: 'signalements',        // + sous-collection votes/{uid}
  pointsEauRepos: 'points_eau_repos',
  zonesOmbre: 'zones_ombre',
  users: 'users',
  admins: 'admins',
} as const;

export type ReportType = 'ombre' | 'boue' | 'inondation' | 'trottoir';
export type PointType = 'eau' | 'banc' | 'abri';

export interface Signalement {
  id?: string;
  type: ReportType;
  lat: number;
  lng: number;
  authorId: string;
  createdAt: Timestamp;   // = serverTimestamp() à la création
  expiresAt: Timestamp;   // max 7 jours après createdAt
  note?: string;          // 280 caractères max
  photoUrl?: string;
  hasPhoto?: boolean;     // la photo est dans signalements/{id}/photos/main (data-URL JPEG)
  confirmations?: number; // compteurs tenus à jour avec chaque vote (voir firestore.rules)
  infirmations?: number;
  lastConfirmedAt?: Timestamp;
}

/** Durée de validité d'un signalement, renouvelée à chaque confirmation. */
export const REPORT_TTL_HOURS = 24;
/** Un signalement infirmé par autant de personnes est retiré de la carte. */
export const REPORT_REMOVE_AT = 3;

export interface Vote {
  id?: string;            // = uid du votant
  value: 'confirm' | 'infirm';
  updatedAt: Timestamp;   // = serverTimestamp()
  initials?: string;      // 2 lettres max, pour les pastilles « SG AM YB »
}

/** Point d'eau ou de repos (banc, abri) : saisi à la main pour la zone pilote. */
export interface PointEauRepos {
  id?: string;
  nom: string;
  type: PointType;
  lat: number;
  lng: number;
  verifieLe?: Timestamp;  // date de la dernière vérification terrain
  exemple?: boolean;      // true = donnée factice à remplacer
}

/**
 * Zone d'ombre estimée (MVP) : un disque avec un score 0-100
 * (0 = plein soleil, 100 = très ombragé). Sert plus tard au calcul du score d'un itinéraire.
 */
export interface ZoneOmbre {
  id?: string;
  nom: string;
  lat: number;
  lng: number;
  rayon: number;          // mètres
  score: number;          // 0-100
  source?: string;        // ex. 'manuel'
  exemple?: boolean;
  updatedAt?: Timestamp;
}
