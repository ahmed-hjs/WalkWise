import { Timestamp } from '@angular/fire/firestore';

// Collections Firestore (doivent correspondre à firestore.rules)
export const COLLECTIONS = {
  signalements: 'signalements',        // + sous-collection votes/{uid}
  pointsEauRepos: 'points_eau_repos',
  zonesOmbre: 'zones_ombre',
  zonesPluie: 'zones_pluie',            // zones qui se remplissent de flaques ou de boue quand il pleut
  users: 'users',
  admins: 'admins',
  notificationsAdmin: 'notifications_admin', // écrites par le serveur de vérification à chaque publication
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
  /** Résultat du serveur de vérification (métadonnées de la photo + IA). */
  verif?: VerifInfo;
  /** Décision de l'admin sur un signalement contesté (« Garder » : les « Infirmer » sont effacés). */
  moderation?: { statut: 'garde'; le: Timestamp };
  /** Publié en mode démo par un administrateur (sans vérification IA), visible une heure seulement. */
  demo?: boolean;
}

export type VerifStatut = 'conforme' | 'incertain' | 'non_verifie' | 'demo';
export interface VerifInfo {
  statut: VerifStatut;
  raison?: string;
  source?: 'exif' | 'appareil'; // lieu de la photo : GPS de la photo ou position du téléphone à la prise
  distance?: number;            // m entre le lieu de la photo et le lieu signalé
  /** 'indisponible' : l'IA n'a pas répondu (après un nouvel essai) ; publié sans analyse de la photo. */
  ia?: 'indisponible';
}

/** Notification à l'admin : un signalement vient d'être publié (il peut le supprimer). */
export interface NotifAdmin {
  id?: string;
  reportId: string;
  type: ReportType;
  lat: number;
  lng: number;
  authorId: string;
  auteur?: string;
  createdAt: Timestamp;
  vue: boolean;
  verdict: VerifStatut;
  /** L'IA n'a pas répondu : photo à regarder en priorité. */
  iaIndisponible?: boolean;
  raison?: string;
  source?: string;
  distance?: number;
}

/** Durée de validité d'un signalement, renouvelée à chaque confirmation. */
export const REPORT_TTL_HOURS = 24;
/** Un signalement infirmé par autant de personnes est retiré de la carte. */
export const REPORT_REMOVE_AT = 3;

export interface Vote {
  id?: string;            // = uid du votant
  value: 'confirm' | 'infirm';
  uid?: string;           // = id du document ; en champ pour la requête « tous mes votes »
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
/**
 * Zone à risque par temps de pluie (flaques, boue), relevée sur le terrain et gérée par l'admin.
 * Permanente, contrairement aux signalements « inondation » (24 h). Affichée et évitée seulement quand il pleut.
 */
export interface ZonePluie {
  id?: string;
  nom: string;
  lat: number;
  lng: number;
  rayon: number;          // mètres
  source?: string;        // 'terrain', 'estimé', 'manuel'
  updatedAt?: Timestamp;
}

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
