import { EnvironmentInjector, Injectable, inject, isDevMode, runInInjectionContext, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import {
  Firestore, Timestamp, collection, collectionData, doc, getDoc, getDocs, query, serverTimestamp, updateDoc, where, writeBatch,
} from '@angular/fire/firestore';
import exifr from 'exifr';
import { Observable } from 'rxjs';
import { AuthService } from './auth.service';
import { IconName } from './icons';
import { haversine } from './itinerary.service';
import { COLLECTIONS, NotifAdmin, REPORT_REMOVE_AT, REPORT_TTL_HOURS, ReportType, Signalement, Vote } from './models';
import { devHost } from './dev-host';
import { VERIF } from './verif.config';
import { useEmulators } from './firebase.config';
import { WALKWISE } from './walkwise.config';

export type VoteValue = 'confirm' | 'infirm';
export type ReportTone = 'blue' | 'amber' | 'red';

/** Libellés, icônes et couleurs des 4 types de signalement (identiques sur le formulaire, la carte et le détail). */
export const REPORT_UI: Record<ReportType, { icon: IconName; label: string; tone: ReportTone }> = {
  inondation: { icon: 'waves', label: 'Zone inondée', tone: 'blue' },
  boue: { icon: 'drop', label: 'Boue / Flaques', tone: 'amber' },
  trottoir: { icon: 'barrier', label: 'Trottoir bloqué', tone: 'red' },
  ombre: { icon: 'sun', label: 'Plein soleil', tone: 'amber' },
};
/** Ordre d'affichage des puces du formulaire (grille 2 × 2 du prototype). */
export const REPORT_TYPES: ReportType[] = ['inondation', 'boue', 'trottoir', 'ombre'];

// Photo originale de l'appareil photo (souvent 3 à 10 Mo) : réduite avant l'envoi, ses métadonnées lues avant.
export const PHOTO_MAX_BYTES = 25 * 1024 * 1024;
const HOUR = 3_600_000;

/**
 * Signalement contesté : encore dans sa durée de validité, au moins un « Infirmer », et au moins autant
 * d'« Infirmer » que de « Confirmer ». Les signalements retirés (3 « Infirmer ») en font partie : l'admin
 * peut les rétablir.
 */
export function estConteste(s: Pick<Signalement, 'expiresAt' | 'confirmations' | 'infirmations'>, now = Date.now()): boolean {
  const inf = s.infirmations ?? 0;
  return !!s.expiresAt && s.expiresAt.toMillis() > now && inf >= 1 && inf >= (s.confirmations ?? 0);
}

/** Liste admin : les plus contestés d'abord, puis les plus récents. */
export function contestes<T extends Pick<Signalement, 'expiresAt' | 'confirmations' | 'infirmations' | 'createdAt'>>(
  l: T[],
  now = Date.now(),
): T[] {
  return l
    .filter((s) => estConteste(s, now))
    .sort((a, b) =>
      (b.infirmations ?? 0) - (a.infirmations ?? 0) || (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
}

/** Numéro lisible affiché à l'utilisateur (#WW-XXXX), tiré de l'identifiant du document. */
export const reportCode = (id: string) => `#WW-${id.slice(0, 4).toUpperCase()}`;

/** Un signalement est « Vérifié » quand plusieurs personnes le confirment et qu'elles sont majoritaires. */
export const isVerified = (s: Pick<Signalement, 'confirmations' | 'infirmations'>) =>
  (s.confirmations ?? 0) >= 2 && (s.confirmations ?? 0) > (s.infirmations ?? 0);

/** Retiré automatiquement après 3 infirmations. */
export const isRemoved = (s: Pick<Signalement, 'infirmations'>) => (s.infirmations ?? 0) >= REPORT_REMOVE_AT;

export interface NewReport {
  type: ReportType;
  lat: number;
  lng: number;
  /** data-URL JPEG produite par prepareReportPhoto() (obligatoire : c'est elle que l'IA vérifie). */
  photo: string;
  /** Métadonnées lues dans le fichier original (lirePhotoMeta) et position du téléphone à la prise. */
  meta: PhotoMeta;
  /** Mode démo (administrateurs) : le serveur publie sans IA, pour une heure. */
  demo?: boolean;
}

/** Métadonnées de la prise de vue, vérifiées par le serveur (date récente, lieu proche du signalement). */
export interface PhotoMeta {
  exif: { date?: string; lat?: number; lng?: number };
  appareil: { lat?: number; lng?: number; acc?: number; t?: string };
}

/** Réponse du serveur de vérification. */
export type VerifResult =
  | { statut: 'publie'; id: string; code: string; verif: { statut: string; raison?: string; ia?: 'indisponible' }; restant?: number; demo?: boolean }
  | { statut: 'reprendre' | 'refuse' | 'limite' | 'erreur'; raison: string; etape?: string };

/** Adresse du serveur de vérification (même hôte que les émulateurs en développement). */
export function verifUrl(): string {
  if (!useEmulators()) return VERIF.prodUrl.replace(/\/$/, '');
  return `http://${devHost()}:${VERIF.devPort}`;
}

/** Lit la date de prise de vue et le GPS d'une photo (EXIF). Rien si le fichier n'en a pas (capture d'écran…). */
export async function lirePhotoMeta(file: File): Promise<PhotoMeta['exif']> {
  const out: PhotoMeta['exif'] = {};
  try {
    const t = await exifr.parse(file, ['DateTimeOriginal', 'CreateDate']);
    const d: unknown = t?.DateTimeOriginal ?? t?.CreateDate;
    if (d instanceof Date && !Number.isNaN(d.getTime())) out.date = d.toISOString();
  } catch { /* pas d'EXIF */ }
  try {
    const g = await exifr.gps(file);
    if (g && Number.isFinite(g.latitude) && Number.isFinite(g.longitude)) {
      out.lat = g.latitude;
      out.lng = g.longitude;
    }
  } catch { /* pas de GPS */ }
  return out;
}

@Injectable({ providedIn: 'root' })
export class ReportService {
  private fs = inject(Firestore);
  private auth = inject(AuthService);
  private injector = inject(EnvironmentInjector);

  /** Demande « montre-moi ce signalement sur la carte » (après l'envoi du formulaire). Consommée par la carte. */
  readonly focus = signal<{ id: string; lat: number; lng: number } | null>(null);

  private run<T>(fn: () => T): T {
    return runInInjectionContext(this.injector, fn);
  }

  // ---------- Création (via le serveur de vérification) ----------
  /**
   * L'app n'écrit plus les signalements elle-même (firestore.rules l'interdit) : le serveur vérifie la limite
   * par jour, les métadonnées de la photo et son contenu (IA), puis publie et prévient l'admin.
   */
  async create(input: NewReport): Promise<VerifResult> {
    const me = this.auth.me();
    if (!me) throw { code: 'ww/not-signed-in' };
    const token = await this.auth.idToken();
    let res: Response;
    try {
      res = await fetch(`${verifUrl()}/signalements`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          type: input.type,
          lat: Number(input.lat.toFixed(6)),
          lng: Number(input.lng.toFixed(6)),
          photo: input.photo,
          exif: input.meta.exif,
          appareil: input.meta.appareil,
          ...(input.demo ? { demo: true } : {}),
        }),
      });
    } catch {
      throw { code: 'ww/verif-unreachable' };
    }
    let body: Partial<VerifResult> & { raison?: string };
    try { body = await res.json(); } catch { body = {}; }
    if (res.status === 401) throw { code: 'ww/not-signed-in' };
    if (body.statut === 'publie' && 'id' in body && typeof body.id === 'string') {
      const ok = body as Extract<VerifResult, { statut: 'publie' }>;
      return { ...ok, code: reportCode(ok.id) };
    }
    if (body.statut && body.raison) return body as VerifResult;
    return { statut: 'erreur', raison: 'Le serveur de vérification a répondu de façon inattendue. Réessayez.' };
  }

  // ---------- Notifications admin ----------
  /** Signalements publiés que l'admin n'a pas encore vus. */
  adminNotifs$(): Observable<NotifAdmin[]> {
    const q = this.run(() => query(collection(this.fs, COLLECTIONS.notificationsAdmin), where('vue', '==', false)));
    return this.run(() => collectionData(q, { idField: 'id' })) as unknown as Observable<NotifAdmin[]>;
  }

  async markSeen(n: NotifAdmin): Promise<void> {
    if (!n.id) return;
    await this.run(() => updateDoc(doc(this.fs, COLLECTIONS.notificationsAdmin, n.id!), { vue: true }));
  }

  /** Suppression manuelle par l'admin depuis la notification : signalement, photo et notification. */
  async removeFromNotif(n: NotifAdmin): Promise<void> {
    const batch = this.run(() => writeBatch(this.fs));
    batch.delete(this.run(() => doc(this.fs, COLLECTIONS.signalements, n.reportId)));
    batch.delete(this.run(() => doc(this.fs, COLLECTIONS.signalements, n.reportId, 'photos', 'main')));
    if (n.id) batch.delete(this.run(() => doc(this.fs, COLLECTIONS.notificationsAdmin, n.id!)));
    await batch.commit();
  }

  /**
   * Admin : « Garder » un signalement contesté. Les votes « Infirmer » sont effacés et le compteur remis à zéro,
   * dans un même batch (les règles laissent l'admin modifier le signalement et supprimer des votes).
   * Les « Confirmer » sont conservés. Le signalement réapparaît s'il avait été retiré.
   */
  async garder(r: Signalement): Promise<void> {
    if (!r.id) return;
    const votes = await this.run(() =>
      getDocs(query(collection(this.fs, COLLECTIONS.signalements, r.id!, 'votes'), where('value', '==', 'infirm'))),
    );
    const batch = this.run(() => writeBatch(this.fs));
    for (const v of votes.docs) batch.delete(v.ref);
    batch.update(this.run(() => doc(this.fs, COLLECTIONS.signalements, r.id!)), {
      infirmations: 0,
      moderation: { statut: 'garde', le: serverTimestamp() },
    });
    await batch.commit();
  }

  /** Signalement actif du même type à moins de 40 m (hors les miens) : on propose de le confirmer plutôt que de créer un doublon. */
  async findDuplicate(type: ReportType, lat: number, lng: number): Promise<(Signalement & { dist: number }) | null> {
    const me = this.auth.me();
    const q = this.run(() =>
      query(collection(this.fs, COLLECTIONS.signalements), where('expiresAt', '>', Timestamp.now())),
    );
    const snap = await this.run(() => getDocs(q));
    let best: (Signalement & { dist: number }) | null = null;
    for (const d of snap.docs) {
      const s = { ...(d.data() as Signalement), id: d.id };
      if (s.type !== type || s.authorId === me?.uid || isRemoved(s)) continue;
      const dist = haversine({ lat, lng }, s);
      if (dist <= 40 && (!best || dist < best.dist)) best = { ...s, dist };
    }
    return best;
  }

  /** Suppression par l'auteur ou l'admin. Les votes restent orphelins (nettoyage possible plus tard par une Cloud Function). */
  async remove(r: Signalement): Promise<void> {
    if (!r.id) return;
    const batch = this.run(() => writeBatch(this.fs));
    batch.delete(this.run(() => doc(this.fs, COLLECTIONS.signalements, r.id!)));
    if (r.hasPhoto) batch.delete(this.run(() => doc(this.fs, COLLECTIONS.signalements, r.id!, 'photos', 'main')));
    await batch.commit();
  }

  // ---------- Votes ----------
  votes$(reportId: string): Observable<Vote[]> {
    return this.run(
      () => collectionData(collection(this.fs, COLLECTIONS.signalements, reportId, 'votes'), { idField: 'id' }),
    ) as unknown as Observable<Vote[]>;
  }

  /**
   * Confirmer / infirmer. Le vote et les compteurs du signalement partent dans UN SEUL batch :
   * firestore.rules vérifie que les compteurs correspondent exactement au changement de vote.
   * Une confirmation renouvelle la validité (24 h, plafonnée à 7 jours après la création).
   */
  async vote(reportId: string, value: VoteValue): Promise<void> {
    const me = this.auth.me();
    if (!me) throw { code: 'ww/not-signed-in' };
    const { reportRef, voteRef, cur, before } = await this.state(reportId, me.uid);
    if (cur.authorId === me.uid) throw { code: 'ww/own-report' };
    if (before === value) return;

    const patch: Record<string, unknown> = {
      confirmations: (cur.confirmations ?? 0) + (value === 'confirm' ? 1 : 0) - (before === 'confirm' ? 1 : 0),
      infirmations: (cur.infirmations ?? 0) + (value === 'infirm' ? 1 : 0) - (before === 'infirm' ? 1 : 0),
    };
    // Un signalement de démo reste limité à son heure : les confirmations ne le prolongent pas
    const demo = cur.demo === true || cur.verif?.statut === 'demo';
    if (value === 'confirm' && before !== 'confirm' && !demo) {
      // Marge de 90 s : la règle compare à l'heure du serveur, pas à l'horloge du téléphone.
      const wanted = Math.min(
        Date.now() + REPORT_TTL_HOURS * HOUR - 90_000,
        cur.createdAt.toMillis() + 7 * 24 * HOUR,
      );
      if (wanted > cur.expiresAt.toMillis()) patch['expiresAt'] = Timestamp.fromMillis(wanted);
      patch['lastConfirmedAt'] = serverTimestamp();
    }

    const batch = this.run(() => writeBatch(this.fs));
    batch.set(voteRef, {
      value,
      uid: me.uid, // permet de retrouver tous les votes d'un utilisateur (statistiques du profil)
      updatedAt: serverTimestamp(),
      initials: this.initials(me.displayName, me.email),
    });
    batch.update(reportRef, patch);
    await batch.commit();
  }

  /** Annuler son vote (bouton « Annuler »). La validité déjà prolongée n'est pas rétablie. */
  async unvote(reportId: string): Promise<void> {
    const me = this.auth.me();
    if (!me) throw { code: 'ww/not-signed-in' };
    const { reportRef, voteRef, cur, before } = await this.state(reportId, me.uid);
    if (before === 'none') return;

    const batch = this.run(() => writeBatch(this.fs));
    batch.delete(voteRef);
    batch.update(reportRef, {
      confirmations: (cur.confirmations ?? 0) - (before === 'confirm' ? 1 : 0),
      infirmations: (cur.infirmations ?? 0) - (before === 'infirm' ? 1 : 0),
    });
    await batch.commit();
  }

  /** Lecture fraiche du signalement et du vote actuel : évite d'écrire des compteurs calculés sur des données périmées. */
  private async state(reportId: string, uid: string) {
    const reportRef = this.run(() => doc(this.fs, COLLECTIONS.signalements, reportId));
    const voteRef = this.run(() => doc(this.fs, COLLECTIONS.signalements, reportId, 'votes', uid));
    const [rs, vs] = await Promise.all([this.run(() => getDoc(reportRef)), this.run(() => getDoc(voteRef))]);
    if (!rs.exists()) throw { code: 'ww/gone' };
    return {
      reportRef,
      voteRef,
      cur: rs.data() as Signalement,
      before: (vs.exists() ? (vs.data() as Vote).value : 'none') as VoteValue | 'none',
    };
  }

  private initials(name: string | null, email: string | null): string {
    const src = (name || email || '?').split('@')[0].replace(/[^\p{L}\s._-]/gu, '');
    const parts = src.split(/[\s._-]+/).filter(Boolean);
    const out = parts.length > 1 ? parts[0][0] + parts[1][0] : (parts[0] ?? '?').slice(0, 2);
    return out.toUpperCase().slice(0, 2);
  }

  // ---------- Photo ----------
  async photoOf(reportId: string): Promise<string | null> {
    try {
      const snap = await this.run(() => getDoc(doc(this.fs, COLLECTIONS.signalements, reportId, 'photos', 'main')));
      const d = snap.exists() ? (snap.data() as { data?: string }).data : null;
      return typeof d === 'string' && d.startsWith('data:image/jpeg;base64,') ? d : null;
    } catch {
      return null;
    }
  }

  // ---------- Textes d'erreur ----------
  errorText(e: unknown): string {
    const code = (e as { code?: string })?.code ?? '';
    switch (code) {
      case 'ww/not-signed-in': return 'Connecte-toi pour envoyer ou confirmer un signalement.';
      case 'ww/own-report': return 'Tu ne peux pas voter sur ton propre signalement.';
      case 'ww/gone': return 'Ce signalement n’existe plus.';
      case 'ww/verif-unreachable': return 'Serveur de vérification injoignable : vérifie ta connexion et réessaie.';
      case 'permission-denied': return 'Action refusée par la base : le signalement a peut-être expiré. Réessaie.';
      case 'unavailable':
      case 'auth/network-request-failed': return 'Réseau indisponible : réessaie dans un instant.';
      default: return 'Une erreur est survenue (' + (code || 'inconnue') + ').';
    }
  }
}

// =====================================================================================================
// Photo : contrôle du fichier puis réduction (JPEG, 1024 px max) pour tenir dans un document Firestore.
// =====================================================================================================
export type PhotoErrorCode = 'ww/bad-type' | 'ww/too-big' | 'ww/decode' | 'ww/still-big';

export const photoErrorText = (e: unknown): string => {
  switch ((e as { code?: string })?.code) {
    case 'ww/bad-type': return 'Format non accepté : choisis une image JPG ou PNG.';
    case 'ww/too-big': return 'Photo trop lourde : 25 Mo maximum.';
    case 'ww/still-big': return 'Cette photo reste trop lourde après réduction : choisis-en une autre.';
    default: return 'Impossible de lire cette image : choisis-en une autre.';
  }
};

const MAX_DATA_URL_CHARS = 350_000; // la règle Firestore refuse au-delà de 400 000

export async function prepareReportPhoto(file: File): Promise<string> {
  if (file.type !== 'image/jpeg' && file.type !== 'image/png') throw { code: 'ww/bad-type' as PhotoErrorCode };
  if (file.size > PHOTO_MAX_BYTES) throw { code: 'ww/too-big' as PhotoErrorCode };

  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject({ code: 'ww/decode' as PhotoErrorCode });
      i.src = url;
    });
    for (const maxSide of [1024, 800, 640]) {
      const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * k));
      const h = Math.max(1, Math.round(img.naturalHeight * k));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw { code: 'ww/decode' as PhotoErrorCode };
      ctx.fillStyle = '#fff'; // PNG transparent -> fond blanc
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      for (const q of [0.72, 0.6, 0.5, 0.4]) {
        const data = canvas.toDataURL('image/jpeg', q);
        if (data.length <= MAX_DATA_URL_CHARS) return data;
      }
    }
    throw { code: 'ww/still-big' as PhotoErrorCode };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// =====================================================================================================
// Lieu : nom de rue lisible (« Av. Habib Bourguiba · Ariana ») via Nominatim / OpenStreetMap.
// =====================================================================================================
export async function placeName(lat: number, lng: number): Promise<string> {
  const fallback = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=17&accept-language=fr&lat=${lat}&lon=${lng}`,
    );
    if (!res.ok) return fallback;
    const j = (await res.json()) as { address?: Record<string, string>; name?: string };
    const a = j.address ?? {};
    const street = a['road'] || a['pedestrian'] || a['footway'] || a['neighbourhood'] || a['suburb'] || j.name || '';
    const city = a['city'] || a['town'] || a['village'] || a['municipality'] || a['county'] || '';
    const label = [street, city].filter(Boolean).join(' · ');
    return label || fallback;
  } catch {
    return fallback;
  }
}
