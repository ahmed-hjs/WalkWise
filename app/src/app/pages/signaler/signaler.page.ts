import { Component, ElementRef, OnDestroy, ViewChild, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { IonContent } from '@ionic/angular';
import { Geolocation } from '@capacitor/geolocation';
import * as L from 'leaflet';
import { AuthService } from '../../core/auth.service';
import { haversine } from '../../core/itinerary.service';
import { ReportType, Signalement } from '../../core/models';
import {
  PhotoMeta, REPORT_TYPES, REPORT_UI, ReportService, lirePhotoMeta, placeName, photoErrorText, prepareReportPhoto,
} from '../../core/report.service';
import { WALKWISE } from '../../core/walkwise.config';
import { WwIconComponent } from '../../core/ww-icon.component';
import { ConnexionService } from '../../core/connexion.service';

type Step = 'form' | 'done';
type PosKind = 'gps' | 'manual' | 'photo' | 'none';
/** Distance maximale photo - signalement acceptée par le serveur de vérification (verif/, DISTANCE_MAX_M). */
const PHOTO_DIST_MAX = 150;
interface LL { lat: number; lng: number; }
interface Done { id: string; code: string; type: ReportType; place: string; at: LL; verif: string; iaIndispo?: boolean; restant?: number; demo?: boolean; }

/**
 * Onglet « Signalement » : écran 6 du prototype (formulaire en 2 clics) puis écran 7 (confirmation).
 * Envoi : ReportService.create() -> signalements/{id} (+ photos/main) ; voir firestore.rules.
 */
@Component({
  selector: 'app-signaler',
  templateUrl: 'signaler.page.html',
  styleUrls: ['signaler.page.scss'],
  imports: [IonContent, WwIconComponent],
})
export class SignalerPage implements OnDestroy {
  private router = inject(Router);
  private reports = inject(ReportService);
  readonly auth = inject(AuthService);

  @ViewChild('adjEl') adjEl?: ElementRef<HTMLDivElement>;

  readonly types = REPORT_TYPES;
  readonly ui = REPORT_UI;

  step = signal<Step>('form');
  type = signal<ReportType | null>(null);

  // Position
  pos = signal<LL | null>(null);
  posKind = signal<PosKind>('gps');
  place = signal('Recherche de votre position…');
  locating = signal(false);
  private placeToken = 0;
  posTitle = computed(() => {
    switch (this.posKind()) {
      case 'manual': return 'Position choisie';
      case 'photo': return 'Lieu de la photo';
      case 'none': return 'Position non partagée';
      default: return 'Position actuelle';
    }
  });
  /** Lieu de prise de la photo (GPS de la photo, sinon position du téléphone au moment de la prise). */
  photoLoc = signal<LL | null>(null);
  /** La photo a été prise loin du lieu du signalement : on propose de déplacer le signalement. */
  photoFar = computed(() => {
    const ph = this.photoLoc();
    const p = this.pos();
    if (!ph || !this.photo()) return null;
    if (!p) return { d: null as number | null };
    const d = haversine(ph, p);
    return d > PHOTO_DIST_MAX ? { d: Math.round(d) as number | null } : null;
  });
  outsideZone = computed(() => {
    const p = this.pos();
    if (!p) return false;
    const z = WALKWISE.pilotZone;
    return haversine(p, z.center) > z.radiusMeters + 500;
  });

  // Photo (obligatoire, prise sur place) et ses métadonnées
  photo = signal<string | null>(null);
  private photoMeta: PhotoMeta | null = null;
  photoBusy = signal(false);
  photoError = signal('');
  /** Message de l'IA quand elle demande une nouvelle photo. */
  retake = signal('');

  // Envoi
  submitting = signal(false);
  error = signal('');
  dup = signal<(Signalement & { dist: number }) | null>(null);
  private dupDismissed = false;
  done = signal<Done | null>(null);

  // Ajuster la position (carte plein écran)
  adjusting = signal(false);
  private adjMap?: L.Map;

  /** Hors ligne : la photo ne peut pas être vérifiée, l'envoi attend le retour du réseau (le formulaire est gardé). */
  readonly connexion = inject(ConnexionService);
  canSubmit = computed(() =>
    !!this.type() && !!this.pos() && !!this.photo() && !this.submitting() && !this.photoBusy() && this.connexion.enLigne());

  ionViewWillEnter() {
    // Position choisie à la main ou lieu de la photo : on la garde ; sinon on redemande la position actuelle
    if (this.step() === 'form' && (this.posKind() === 'gps' || this.posKind() === 'none')) void this.locate();
  }

  ngOnDestroy() {
    this.adjMap?.remove();
  }

  // ---------- Type de problème ----------
  pickType(t: ReportType) {
    this.type.set(t);
    this.error.set('');
    this.dup.set(null);
    this.dupDismissed = false;
  }

  // ---------- Position ----------
  async locate() {
    this.locating.set(true);
    try {
      const p = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 8000 });
      this.setPos({ lat: p.coords.latitude, lng: p.coords.longitude }, 'gps');
    } catch {
      // Pas de GPS ou permission refusée : on ne suppose aucune position, l'utilisateur la choisit.
      this.pos.set(null);
      this.posKind.set('none');
      this.place.set('Activez la localisation ou choisissez sur la carte');
    } finally {
      this.locating.set(false);
    }
  }

  private setPos(p: LL, kind: PosKind) {
    this.pos.set(p);
    this.posKind.set(kind);
    this.dup.set(null);
    this.dupDismissed = false;
    const token = ++this.placeToken;
    this.place.set('Recherche de l’adresse…');
    void placeName(p.lat, p.lng).then((label) => {
      if (token === this.placeToken) this.place.set(label);
    });
  }

  /** Bouton « Ma position » : revient à la position GPS actuelle. */
  useMyPosition() {
    void this.locate();
  }

  /** Suggestion : placer le signalement là où la photo a été prise. */
  usePhotoLocation() {
    const ph = this.photoLoc();
    if (ph) this.setPos(ph, 'photo');
  }

  openAdjust() {
    this.adjusting.set(true);
    setTimeout(() => this.initAdjustMap(), 50);
  }

  private initAdjustMap() {
    const el = this.adjEl?.nativeElement;
    if (!el) return;
    const start = this.pos() ?? WALKWISE.pilotZone.center;
    this.adjMap?.remove();
    this.adjMap = L.map(el, { zoomControl: false }).setView(L.latLng(start.lat, start.lng), 18);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(this.adjMap);
    setTimeout(() => this.adjMap?.invalidateSize(), 0);
  }

  confirmAdjust() {
    const c = this.adjMap?.getCenter();
    if (c) this.setPos({ lat: c.lat, lng: c.lng }, 'manual');
    this.closeAdjust();
  }

  closeAdjust() {
    this.adjMap?.remove();
    this.adjMap = undefined;
    this.adjusting.set(false);
  }

  // ---------- Photo ----------
  /**
   * Photo prise avec l'appareil photo (attribut capture) : on lit d'abord ses métadonnées dans le fichier
   * original (date, GPS), on relève la position du téléphone au même moment, puis on la réduit pour l'envoi.
   */
  async onFile(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // permet de reprendre une photo
    if (!file) return;
    this.photoBusy.set(true);
    this.photoError.set('');
    this.error.set('');
    try {
      const [exif, appareil, data] = await Promise.all([
        lirePhotoMeta(file),
        this.positionAppareil(),
        prepareReportPhoto(file),
      ]);
      this.photoMeta = { exif, appareil };
      this.photo.set(data);
      const loc = exif.lat != null && exif.lng != null ? { lat: exif.lat, lng: exif.lng }
        : appareil.lat != null && appareil.lng != null ? { lat: appareil.lat, lng: appareil.lng } : null;
      this.photoLoc.set(loc);
      // Pas encore de position de signalement : on prend directement le lieu de la photo
      if (loc && !this.pos()) this.setPos(loc, 'photo');
    } catch (e) {
      this.photoMeta = null;
      this.photoError.set(photoErrorText(e));
    } finally {
      this.photoBusy.set(false);
    }
  }

  private async positionAppareil(): Promise<PhotoMeta['appareil']> {
    try {
      const p = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
      return { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy, t: new Date(p.timestamp).toISOString() };
    } catch {
      return {};
    }
  }

  removePhoto() {
    this.photo.set(null);
    this.photoMeta = null;
    this.photoLoc.set(null);
    this.photoError.set('');
  }

  // ---------- Envoi ----------
  /**
   * demo = true (bouton 🎬, administrateurs seulement) : le serveur publie sans vérification IA, pour une heure.
   * Le serveur revérifie que l'utilisateur est administrateur : le bouton seul ne donne aucun droit.
   */
  async submit(demo = false) {
    const type = this.type();
    const pos = this.pos();
    if (!type || !pos || this.submitting()) return;
    this.submitting.set(true);
    this.error.set('');
    try {
      if (!this.dupDismissed) {
        const d = await this.reports.findDuplicate(type, pos.lat, pos.lng);
        if (d) {
          this.dup.set(d);
          return;
        }
      }
      const photo = this.photo();
      if (!photo || !this.photoMeta) {
        this.photoError.set('Prenez une photo du problème, sur place.');
        return;
      }
      const res = await this.reports.create({ type, lat: pos.lat, lng: pos.lng, photo, meta: this.photoMeta, demo });
      if (res.statut === 'publie') {
        this.retake.set('');
        this.done.set({
          id: res.id, code: res.code, type, place: this.place(), at: pos, verif: res.verif.statut,
          iaIndispo: res.verif.ia === 'indisponible', restant: res.restant, demo: res.verif.statut === 'demo',
        });
        this.step.set('done');
      } else if (res.statut === 'reprendre') {
        // L'IA hésite : nouvelle photo demandée (à la 2e hésitation, le serveur publie quand même)
        this.removePhoto();
        this.retake.set(res.raison);
      } else {
        // IA momentanément indisponible (serveur réglé sur « refuser ») : la photo reste valable, on la garde
        // pour réessayer ; dans les autres refus (métadonnées, contenu), il faut une nouvelle photo.
        if (res.etape && res.etape !== 'ia_indisponible') this.removePhoto();
        this.error.set(res.raison);
      }
    } catch (e) {
      console.error(e);
      this.error.set(this.reports.errorText(e));
    } finally {
      this.submitting.set(false);
    }
  }

  /** « Le confirmer » : plutôt qu'un doublon, on ajoute sa confirmation au signalement existant. */
  async confirmDuplicate() {
    const d = this.dup();
    if (!d?.id || this.submitting()) return;
    this.submitting.set(true);
    this.error.set('');
    try {
      await this.reports.vote(d.id, 'confirm');
      this.reports.focus.set({ id: d.id, lat: d.lat, lng: d.lng });
      this.reset();
      await this.router.navigateByUrl('/tabs/carte');
    } catch (e) {
      console.error(e);
      this.error.set(this.reports.errorText(e));
    } finally {
      this.submitting.set(false);
    }
  }

  keepAnyway() {
    this.dupDismissed = true;
    this.dup.set(null);
    void this.submit();
  }

  // ---------- Navigation ----------
  backToMap() {
    const d = this.done();
    if (d) this.reports.focus.set({ id: d.id, lat: d.at.lat, lng: d.at.lng });
    this.reset();
    void this.router.navigateByUrl('/tabs/carte');
  }

  closeForm() {
    this.reset();
    void this.router.navigateByUrl('/tabs/carte');
  }

  another() {
    this.reset();
    void this.locate();
  }

  goLogin() {
    void this.router.navigateByUrl('/tabs/profil');
  }

  private reset() {
    this.step.set('form');
    this.type.set(null);
    this.photo.set(null);
    this.photoMeta = null;
    this.photoError.set('');
    this.retake.set('');
    this.error.set('');
    this.dup.set(null);
    this.dupDismissed = false;
    this.done.set(null);
    this.posKind.set('gps'); // la prochaine entrée redemande la position actuelle
  }

  fmtDist(m: number) {
    return `${Math.max(5, Math.round(m / 5) * 5)} m`;
  }
}
