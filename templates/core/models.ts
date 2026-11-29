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
}

export interface Vote {
  value: 'confirm' | 'infirm';
  updatedAt: Timestamp;   // = serverTimestamp()
}
