import {
  Component, ElementRef, EnvironmentInjector, OnDestroy, OnInit, ViewChild,
  computed, effect, inject, isDevMode, runInInjectionContext, signal, untracked,
} from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Router } from '@angular/router';
import { IonButton, IonChip, IonContent, IonInput, IonLabel, IonRange } from '@ionic/angular';
import * as L from 'leaflet';
import { Observable, Subscription } from 'rxjs';
import {
  Firestore, Timestamp, addDoc, collection, collectionData, deleteDoc, doc, query, serverTimestamp, where,
} from '@angular/fire/firestore';
import { Geolocation } from '@capacitor/geolocation';
import { WALKWISE } from '../../core/walkwise.config';
import { devHost, setDevHost } from '../../core/dev-host';
import { useEmulators } from '../../core/firebase.config';
import { AuthService } from '../../core/auth.service';
import { COLLECTIONS, NotifAdmin, PointEauRepos, ReportType, Signalement, ZoneOmbre, ZonePluie } from '../../core/models';
import { ZonesPluieService } from '../../core/zones-pluie.service';
import { DemoMeteo, DemoService, modeDepuisMeteo } from '../../core/demo.service';
import { AlertesPluieService } from '../../core/alertes-pluie.service';
import { IconName, svg } from '../../core/icons';
import { WwIconComponent } from '../../core/ww-icon.component';
import { REPORT_UI, ReportService, contestes, isRemoved } from '../../core/report.service';
import { ZoneEdition, ZonesService, validerZone } from '../../core/zones.service';
import { ConnexionService } from '../../core/connexion.service';
import { ReportSheetComponent } from './report-sheet.component';
import { PrefsService } from '../../core/prefs.service';
import { Mode, WeatherService } from '../../core/weather.service';
import {
  Candidate, Ctx, Evaluated, ItineraryService, LL, Plan, dateAt, haversine, pointAt, distToPolyline,
} from '../../core/itinerary.service';
import { RouteTracker, fmtDistance, stepsFromGeometry } from '../../core/navigation';
import type { Manoeuvre, NavState } from '../../core/navigation';
import { OmbreService } from '../../core/ombre.service';
import { ALTITUDE_MIN, soleil } from '../../core/ombre';
import * as SunCalc from 'suncalc';

type LayerKey = 'eau' | 'signalements' | 'ombre';
type DraftKind = 'eau' | 'banc' | 'abri' | 'ombre' | 'pluie';
type View = 'map' | 'search' | 'routes' | 'nav';
type Tone = 'blue' | 'amber' | 'red' | 'dark';
type HourChoice = 'now' | 'p2' | 'p4' | 'other';
interface Dest { name: string; lat: number; lng: number; }
interface SearchResult extends Dest { id: number; }

const POINT_INFO: Record<string, { icon: IconName; tone: Tone; label: string }> = {
  eau: { icon: 'drop', tone: 'blue', label: "Point d'eau" },
  banc: { icon: 'bench', tone: 'amber', label: 'Banc' },
  abri: { icon: 'umbrella', tone: 'amber', label: 'Abri' },
};

// Couleur des épingles de signalement sur la carte (le détail est dans ReportSheetComponent)
const REPORT_PIN_TONE: Record<ReportType, Tone> = { ombre: 'amber', boue: 'amber', inondation: 'red', trottoir: 'red' };

const KINDS: { id: DraftKind; emoji: string; label: string }[] = [
  { id: 'eau', emoji: '💧', label: "Point d'eau" },
  { id: 'banc', emoji: '🪑', label: 'Banc' },
  { id: 'abri', emoji: '⛱️', label: 'Abri' },
  { id: 'ombre', emoji: '🌳', label: "Zone d'ombre" },
  { id: 'pluie', emoji: '🌧️', label: 'Zone de pluie' },
];

/** Zones de pluie (flaques, boue) : brun, en pointillés. */
const PLUIE_STYLE: L.CircleMarkerOptions = { color: '#92400E', weight: 2, dashArray: '4 4', fillColor: '#B45309', fillOpacity: 0.28 };

const scoreColor = (score: number) => (score >= 70 ? '#16A34A' : score >= 40 ? '#F59E0B' : '#EF4444');
const RECENTS_KEY = 'ww.recents';
const fmtScore = (n: number) => n.toFixed(1).replace('.', ',');

@Component({
  selector: 'app-carte',
  templateUrl: 'carte.page.html',
  styleUrls: ['carte.page.scss'],
  imports: [IonButton, IonChip, IonContent, IonInput, IonLabel, IonRange, WwIconComponent, ReportSheetComponent],
})
export class CartePage implements OnInit, OnDestroy {
  @ViewChild('mapEl', { static: true }) mapEl!: ElementRef<HTMLDivElement>;
  @ViewChild('searchInput') searchInput?: ElementRef<HTMLInputElement>;

  private firestore = inject(Firestore);
  private router = inject(Router);
  private injector = inject(EnvironmentInjector);
  private auth = inject(AuthService);
  private routing = inject(ItineraryService);
  readonly prefs = inject(PrefsService);
  private ombre = inject(OmbreService);
  private reportSvc = inject(ReportService);
  readonly weather = inject(WeatherService);

  readonly isAdmin = this.auth.isAdmin;
  readonly kinds = KINDS;
  readonly fmtScore = fmtScore;

  // Créés ici (contexte d'injection) puis souscrits dans ngOnInit
  private points$ = collectionData(
    collection(this.firestore, COLLECTIONS.pointsEauRepos), { idField: 'id' },
  ) as unknown as Observable<PointEauRepos[]>;
  private zones$ = collectionData(
    collection(this.firestore, COLLECTIONS.zonesOmbre), { idField: 'id' },
  ) as unknown as Observable<ZoneOmbre[]>;
  private zonesPluie$ = collectionData(
    collection(this.firestore, COLLECTIONS.zonesPluie), { idField: 'id' },
  ) as unknown as Observable<ZonePluie[]>;
  private signalements$ = collectionData(
    query(collection(this.firestore, COLLECTIONS.signalements), where('expiresAt', '>', Timestamp.now())),
    { idField: 'id' },
  ) as unknown as Observable<Signalement[]>;

  // ---------- Détail d'un signalement (écran 8) ----------
  selectedReport = signal<Signalement | null>(null);
  selectedDistance = computed(() => {
    const r = this.selectedReport();
    const me = this.meLLSig();
    return r && me ? haversine(me, r) : null;
  });
  private meLLSig = signal<LL | null>(null);
  private selRing?: L.Marker;
  private pendingFocus: { id: string; lat: number; lng: number } | null = null;

  // ---------- Admin : notifications des signalements publiés par le serveur de vérification ----------
  readonly reportUi = REPORT_UI;
  notifs = signal<NotifAdmin[]>([]);
  notifsOpen = signal(false);
  notifBusy = signal('');
  private notifSub?: Subscription;
  readonly verdictLabel: Record<string, string> = {
    conforme: 'Photo vérifiée par l’IA', incertain: 'IA incertaine (2e photo)', non_verifie: 'Non analysée (IA indisponible)', demo: 'Démo · sans IA (1 h)',
  };

  // ---------- Admin : signalements contestés (autant d'« Infirmer » que de « Confirmer », ou plus) ----------
  /** Tous les signalements encore valides, y compris ceux retirés de la carte par 3 « Infirmer ». */
  private valides = signal<Signalement[]>([]);
  contestesOpen = signal(false);
  contBusy = signal('');
  /** Confirmation en deux temps : le premier toucher arme l'action, le second l'exécute. */
  contArme = signal<{ id: string; action: 'garder' | 'supprimer' } | null>(null);
  private contArmeTimer?: ReturnType<typeof setTimeout>;
  contestesList = computed(() => (this.isAdmin() ? contestes(this.valides(), this.now().getTime()) : []));
  readonly isRemoved = isRemoved;

  agoMs(ms?: number): string {
    const min = Math.max(0, Math.round((Date.now() - (ms ?? Date.now())) / 60000));
    return min < 1 ? 'à l’instant' : min < 60 ? `il y a ${min} min` : `il y a ${Math.round(min / 60)} h`;
  }

  /** true si l'action peut partir (second toucher) ; sinon arme l'action pendant 4 s. */
  private contConfirme(r: Signalement, action: 'garder' | 'supprimer'): boolean {
    const a = this.contArme();
    if (a && a.id === r.id && a.action === action) {
      this.contArme.set(null);
      clearTimeout(this.contArmeTimer);
      return true;
    }
    this.contArme.set({ id: r.id ?? '', action });
    clearTimeout(this.contArmeTimer);
    this.contArmeTimer = setTimeout(() => this.contArme.set(null), 4000);
    return false;
  }

  estArme(r: Signalement, action: 'garder' | 'supprimer'): boolean {
    const a = this.contArme();
    return !!a && a.id === r.id && a.action === action;
  }

  fermerContestes() {
    this.contestesOpen.set(false);
    this.contArme.set(null);
  }

  contVoir(r: Signalement) {
    this.fermerContestes();
    if (!isRemoved(r)) this.openReport(r);
    else this.map.flyTo([r.lat, r.lng], 18);
  }

  async contGarder(r: Signalement) {
    if (this.contBusy() || !this.contConfirme(r, 'garder')) return;
    this.contBusy.set(r.id ?? 'x');
    try {
      await this.reportSvc.garder(r);
      this.showToast('Signalement gardé : les « Infirmer » sont effacés');
    } catch (e) {
      console.error(e);
      this.showToast('Action impossible : réessaie.');
    } finally {
      this.contBusy.set('');
    }
  }

  async contSupprimer(r: Signalement) {
    if (this.contBusy() || !this.contConfirme(r, 'supprimer')) return;
    this.contBusy.set(r.id ?? 'x');
    try {
      await this.reportSvc.remove(r);
      if (this.selectedReport()?.id === r.id) this.closeReport();
      this.showToast('Signalement supprimé');
    } catch (e) {
      console.error(e);
      this.showToast('Suppression impossible : réessaie.');
    } finally {
      this.contBusy.set('');
    }
  }

  private watchNotifs(admin: boolean) {
    this.notifSub?.unsubscribe();
    this.notifSub = undefined;
    if (!admin) { this.notifs.set([]); this.notifsOpen.set(false); return; }
    this.notifSub = this.reportSvc.adminNotifs$().subscribe({
      next: (l) => this.notifs.set([...l].sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0))),
      error: (e) => console.error(e),
    });
  }

  agoText(n: NotifAdmin): string {
    const ms = Date.now() - (n.createdAt?.toMillis?.() ?? Date.now());
    const min = Math.max(0, Math.round(ms / 60000));
    return min < 1 ? 'à l’instant' : min < 60 ? `il y a ${min} min` : `il y a ${Math.round(min / 60)} h`;
  }

  async notifSee(n: NotifAdmin) {
    this.notifsOpen.set(false);
    void this.reportSvc.markSeen(n).catch((e) => console.error(e));
    const hit = this.lastSignalements.find((r) => r.id === n.reportId);
    if (hit) this.openReport(hit);
    else this.map.flyTo([n.lat, n.lng], 18);
  }

  async notifSeen(n: NotifAdmin) {
    try { await this.reportSvc.markSeen(n); } catch (e) { console.error(e); }
  }

  async notifDelete(n: NotifAdmin) {
    if (this.notifBusy()) return;
    this.notifBusy.set(n.id ?? 'x');
    try {
      await this.reportSvc.removeFromNotif(n);
      if (this.selectedReport()?.id === n.reportId) this.closeReport();
      this.showToast('Signalement supprimé');
    } catch (e) {
      console.error(e);
      this.showToast('Suppression impossible : réessaie.');
    } finally {
      this.notifBusy.set('');
    }
  }

  async notifAllSeen() {
    await Promise.all(this.notifs().map((n) => this.reportSvc.markSeen(n).catch(() => undefined)));
    this.notifsOpen.set(false);
  }

  private map!: L.Map;
  private layers: Record<LayerKey, L.LayerGroup> = {
    eau: L.layerGroup(),
    signalements: L.layerGroup(),
    ombre: L.layerGroup(),
  };
  private routeLayer = L.layerGroup();
  /** Zones de pluie : visibles seulement quand il pleut (ou en mode admin, pour les gérer). */
  private pluieLayer = L.layerGroup();
  protected lastZonesPluie: ZonePluie[] = [];
  private readonly zonesPluieSvc = inject(ZonesPluieService);
  private subs = new Subscription();
  private meMarker?: L.Marker;
  private meLL?: L.LatLng;
  private lastPoints: PointEauRepos[] = [];
  private lastZones: ZoneOmbre[] = [];
  private lastSignalements: Signalement[] = [];
  private searchTimer?: ReturnType<typeof setTimeout>;
  private toastTimer?: ReturnType<typeof setTimeout>;

  // ---------- Écran principal ----------
  view = signal<View>('map');
  show = signal<Record<LayerKey, boolean>>({ eau: true, signalements: true, ombre: false });
  locError = signal('');
  hasExamples = signal(false);
  toast = signal('');
  /** Heure actuelle, rafraîchie chaque minute (le curseur et le mode nuit en dépendent). */
  private now = signal(new Date()); // heure « actuelle » : réelle ou imposée par le menu Démo (voir demo.maintenant)
  get nowHour(): number { return this.now().getHours(); }
  /** Heure actuelle en heures décimales (13,2 = 13 h 12). */
  private nowFrac = computed(() => this.now().getHours() + this.now().getMinutes() / 60);
  private clock = setInterval(() => this.now.set(this.demo.maintenant()), 60_000);
  mapWeather = computed(() => this.weather.at(this.now().getHours()));
  mapWeatherText = computed(() => {
    const w = this.mapWeather();
    return w.live || w.sim ? `${w.temp} °C · UV ${w.uv} · ${this.weather.label(w)}` : 'Météo indisponible';
  });

  // ---------- Recherche de destination (écran 3) ----------
  query = signal('');
  results = signal<SearchResult[]>([]);
  searching = signal(false);
  searched = signal(false);
  recents = signal<Dest[]>(this.loadRecents());
  nearby = signal<{ name: string; lat: number; lng: number; icon: IconName; dist: number; tone: Tone }[]>([]);
  hourChoice = signal<HourChoice>('now');
  /** Curseur : de l'heure actuelle à +10 h (une heure > 23 = le lendemain). */
  static readonly PLAGE = 10;
  otherHours = computed(() => Array.from({ length: CartePage.PLAGE }, (_, i) => this.nowFrac() + i + 1));

  // ---------- Comparateur d'itinéraires (écran 4) ----------
  /** Heure de départ en heures décimales, à la minute près (peut dépasser 24 = demain). */
  hour = signal(new Date().getHours() + new Date().getMinutes() / 60);
  rangeMin = computed(() => this.nowFrac());
  rangeMax = computed(() => this.nowFrac() + CartePage.PLAGE);
  /** Position du curseur : minutes après maintenant (0 à 600, pas d'une minute). */
  sliderMin = computed(() => Math.max(0, Math.min(CartePage.PLAGE * 60, Math.round((this.hour() - this.nowFrac()) * 60))));
  /** Bulle affichée au-dessus du bouton pendant le glissement. */
  pinFmt = (v: number) => {
    const tot = Math.round((this.nowFrac() + v / 60) * 60);
    return `${Math.floor(tot / 60) % 24}:${String(tot % 60).padStart(2, '0')}`;
  };
  rangeMid = computed(() => (this.rangeMin() + this.rangeMax()) / 2);
  /**
   * Mode du calcul d'itinéraire : imposé par le menu Démo, ou déduit de la vraie météo à l'heure de départ
   * (pluie probable : zones inondées et boueuses évitées ; forte chaleur : ombre et points d'eau privilégiés).
   */
  readonly demo = inject(DemoService);
  mode = computed<Mode>(() => {
    const d = this.demo.meteo();
    if (d === 'pluie') return 'pluie';
    if (d === 'chaude') return 'canicule';
    if (d === 'normale') return 'normal';
    return modeDepuisMeteo(this.weather.atReel(this.hour()));
  });
  dest = signal<Dest | null>(null);
  originName = signal('Ma position');
  /** Point de départ choisi par l'utilisateur ; null = position GPS. */
  customOrigin = signal<Dest | null>(null);
  originLabel = computed(() => this.customOrigin()?.name ?? 'Ma position');
  /** Le panneau de recherche sert à choisir la destination ou le départ. */
  searchTarget = signal<'dest' | 'origin'>('dest');
  pickingOrigin = signal(false);
  /** Écran à rouvrir une fois le départ choisi. */
  private originReturn: 'search' | 'routes' = 'search';
  plan = signal<Plan | null>(null);
  selected = signal<'short' | 'best'>('best');
  loadingRoute = signal(false);
  routeNote = signal('');
  estimated = signal(false);
  private cands: Candidate[] = [];
  private userPicked = false;
  private origin: LL | null = null;

  wx = computed(() => this.weather.at(this.hour()));
  wxChip = computed(() => {
    const w = this.wx();
    if (!w.live && !w.sim) return 'Météo n/d';
    return this.mode() === 'pluie' ? `${w.temp} °C · Pluie ${w.rain} %` : `${w.temp} °C · UV ${w.uv}`;
  });
  isRain = computed(() => this.mode() === 'pluie');
  headScore = computed(() => {
    const p = this.plan();
    if (!p || this.isRain() || p.night) return '';
    const e = this.selected() === 'short' ? p.short : p.best;
    return fmtScore(e.score);
  });
  floodCount = signal(0);

  // ---------- Mode administrateur ----------
  adminMode = signal<'off' | 'pick' | 'form'>('off');
  draft = signal<{ kind: DraftKind; nom: string; rayon: number; score: number }>({
    kind: 'eau', nom: '', rayon: 80, score: 70,
  });
  draftPos = signal<L.LatLng | null>(null);
  saving = signal(false);
  adminError = signal('');
  coords = computed(() => {
    const p = this.draftPos();
    return p ? `${p.lat.toFixed(5)}, ${p.lng.toFixed(5)}` : '';
  });
  private draftMarker?: L.Marker;
  private draftCircle?: L.Circle;

  constructor() {
    // Mode Pluie / Canicule (démo ou vraie météo) : fond de carte et itinéraires
    let modePrec: Mode | null = null;
    effect(() => {
      const m = this.mode();
      untracked(() => {
        if (modePrec !== null && m !== modePrec && this.mapEl) this.onModeChange();
        else if (this.mapEl) this.syncMapMode();
        modePrec = m;
      });
    });
    // Moment imposé par le menu Démo (Jour / Nuit / Réel) : l'horloge de l'app saute à cette heure,
    // le départ revient à « Maintenant » et l'ombre, les scores et l'éclairage de la carte suivent.
    let momentPrec = this.demo.moment();
    effect(() => {
      const m = this.demo.moment();
      untracked(() => {
        if (m === momentPrec) return;
        momentPrec = m;
        this.now.set(this.demo.maintenant());
        this.hour.set(this.nowFrac());
        this.hourChoice.set('now');
        if (this.view() === 'routes') { this.userPicked = false; this.recompute(); }
      });
    });
    // Zones de pluie : affichées dès qu'il pleut (ou en mode admin)
    effect(() => {
      this.isRain();
      this.adminMode();
      untracked(() => this.applyPluieLayer());
    });
    // Admin : suivre les nouveaux signalements publiés (notification + suppression manuelle)
    effect(() => this.watchNotifs(this.isAdmin()));
    // Mode nuit : fond de carte sombre du coucher au lever du soleil (comme les modes Pluie et Canicule)
    effect(() => {
      // Passage progressif : --nuit va de 0 (soleil à 6° au-dessus de l'horizon) à 1 (6° en dessous)
      this.mapEl?.nativeElement.style.setProperty('--nuit', this.nightLevel().toFixed(3));
    });
    // Quand le statut admin change : réafficher les marqueurs (bouton « Supprimer ») et fermer l'éditeur
    effect(() => {
      const admin = this.isAdmin();
      untracked(() => {
        if (!admin) this.cancel();
        this.renderPoints(this.lastPoints);
        this.renderZones(this.lastZones);
        this.renderSignalements(this.lastSignalements);
      });
    });
    // Préférences changées (onglet Profil) : durées et choix proposé par défaut recalculés
    effect(() => {
      this.prefs.allure();
      this.prefs.shadePriority();
      untracked(() => {
        if (this.view() !== 'routes') return;
        this.userPicked = false;
        this.recompute();
      });
    });
  }

  ngOnInit() {
    this.initMap();
    void this.weather.load();
    // Bâtiments et arbres embarqués : dès qu'ils sont chargés, le score d'ombre passe en calcul réel
    void this.ombre.charger().then((idx) => {
      if (!idx) return;
      // Mention obligatoire des sources des bâtiments (OSM ; Overture si utilisé)
      if (/overture/i.test(this.ombre.source())) this.attrib?.addAttribution('Overture Maps');
      if (this.view() === 'routes') this.recompute();
    });
    this.subs.add(this.points$.subscribe({
      next: (p) => { this.lastPoints = p; this.renderPoints(p); this.updateExamples(); this.refreshNearby(); },
      error: (e) => console.error(e),
    }));
    this.subs.add(this.zones$.subscribe({
      next: (z) => {
        this.lastZones = z;
        // Zone en cours d'édition supprimée entre-temps (autre admin) : on ferme la fiche
        const ed = this.zoneEdit();
        if (ed && !z.some((x) => x.id === ed.id)) { this.zoneEdit.set(null); this.dessinerApercuZone(); }
        this.renderZones(z);
        this.updateExamples();
        // Zones modifiées : l'ombre des itinéraires affichés est réévaluée (sans nouvel appel réseau)
        if (this.view() === 'routes') this.recompute();
      },
      error: (e) => console.error(e),
    }));
    this.subs.add(this.zonesPluie$.subscribe({
      next: (z) => {
        this.lastZonesPluie = z;
        this.renderZonesPluie(z);
        if (this.view() === 'routes') this.recompute();
      },
      error: (e) => console.error(e),
    }));
    this.subs.add(this.signalements$.subscribe({
      next: (all) => {
        // Un signalement infirmé par 3 personnes est retiré de la carte et des calculs d'itinéraire
        this.valides.set(all);
        const s = all.filter((r) => !isRemoved(r));
        this.lastSignalements = s;
        this.renderSignalements(s);
        this.syncSelected(s);
        if (this.view() === 'routes') this.recompute();
      },
      error: (e) => console.error(e),
    }));
  }

  ionViewDidEnter() {
    setTimeout(() => this.map?.invalidateSize(), 0);
    // Retour du formulaire de signalement : on montre le signalement qui vient d'être envoyé / confirmé
    const f = this.reportSvc.focus();
    if (f) {
      this.reportSvc.focus.set(null);
      this.pendingFocus = f;
      this.backToMapIfNeeded();
      this.map.flyTo([f.lat, f.lng], 18);
      this.syncSelected(this.lastSignalements);
    }
  }

  private backToMapIfNeeded() {
    if (this.view() !== 'map') this.backFromRoutes();
  }

  ngOnDestroy() {
    this.subs.unsubscribe();
    this.notifSub?.unsubscribe();
    this.stopNavSources();
    clearTimeout(this.searchTimer);
    clearTimeout(this.toastTimer);
    clearInterval(this.clock);
    this.cancel();
    this.map?.remove();
  }

  // ---------- Carte ----------
  private initMap() {
    const { center, defaultZoom, radiusMeters } = WALKWISE.pilotZone;

    // Forcer la taille du conteneur avant que Leaflet ne lise son style
    const el = this.mapEl.nativeElement;
    el.style.position = 'absolute';
    el.style.inset = '0';

    this.map = L.map(el, { zoomControl: false, attributionControl: false })
      .setView(L.latLng(center.lat, center.lng), defaultZoom);
    // Mention obligatoire (licence ODbL d'OpenStreetMap), en petit et en haut à droite : elle ne gêne plus
    // la météo ni le bouton +. Le logo « Leaflet » (facultatif) est retiré.
    this.attrib = L.control.attribution({ prefix: false, position: 'topright' }).addTo(this.map);

    // Ombres portées : un calque à part, opaque à l'intérieur et translucide dans son ensemble.
    // Les ombres qui se chevauchent se fondent en une seule teinte au lieu de s'assombrir.
    const pane = this.map.createPane('ombres');
    pane.style.zIndex = '390';
    pane.style.opacity = '0.3';
    pane.style.pointerEvents = 'none';
    this.shadowRenderer = L.canvas({ pane: 'ombres', padding: 0.5 });
    el.style.setProperty('--nuit', this.nightLevel().toFixed(3));

    // Fond de carte OpenStreetMap (bâtiments et arbres du calcul d'ombre : mêmes données, licence ODbL)
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(this.map);

    // Contour de la zone pilote
    L.circle(L.latLng(center.lat, center.lng), {
      radius: radiusMeters, color: '#1F2937', weight: 1, dashArray: '6 6', fill: false, interactive: false,
    }).addTo(this.map);

    this.map.on('click', (e: L.LeafletMouseEvent) => this.onMapClick(e));
    Object.values(this.layers).forEach((l) => l.addTo(this.map));
    this.routeLayer.addTo(this.map);
    this.applyLayers();
    this.applyPluieLayer();

    // Recalcule la taille de la carte quand son conteneur change de taille
    new ResizeObserver(() => this.map?.invalidateSize()).observe(el);
  }

  toggle(key: LayerKey) {
    this.show.update((s) => ({ ...s, [key]: !s[key] }));
    this.applyLayers();
  }

  /** En mode itinéraires, les couches de la carte principale sont masquées. */
  private applyLayers() {
    (Object.keys(this.layers) as LayerKey[]).forEach((k) => {
      const want = this.show()[k] && this.view() !== 'routes' && this.view() !== 'nav';
      const has = this.map.hasLayer(this.layers[k]);
      if (want && !has) this.layers[k].addTo(this.map);
      if (!want && has) this.map.removeLayer(this.layers[k]);
    });
  }

  /** Quand il pleut (vraie météo ou démo), ou en mode admin : zones de flaques et de boue, y compris sur les itinéraires. */
  private applyPluieLayer() {
    if (!this.map) return;
    const want = this.isRain() || this.adminMode() !== 'off';
    const has = this.map.hasLayer(this.pluieLayer);
    if (want && !has) this.pluieLayer.addTo(this.map);
    if (!want && has) this.map.removeLayer(this.pluieLayer);
  }

  private renderZonesPluie(zones: ZonePluie[]) {
    this.pluieLayer.clearLayers();
    for (const z of zones) {
      if (typeof z.lat !== 'number' || typeof z.lng !== 'number') continue;
      L.circle([z.lat, z.lng], { ...PLUIE_STYLE, radius: z.rayon })
        .bindPopup(this.popup(z.nom, ['Flaques ou boue par temps de pluie', `Rayon ${z.rayon} m`],
          { col: COLLECTIONS.zonesPluie, id: z.id }))
        .addTo(this.pluieLayer);
    }
  }

  private updateExamples() {
    this.hasExamples.set(this.lastPoints.some((p) => p.exemple) || this.lastZones.some((z) => z.exemple));
  }

  /** Marqueur « pastille + tige + point » du prototype. */
  private pin(icon: IconName, tone: Tone) {
    return L.divIcon({
      className: '',
      html: `<div class="wpin ${tone}"><span class="wpin-head">${svg(icon, 20, 2.2)}</span><span class="wpin-stem"></span><span class="wpin-dot"></span></div>`,
      iconSize: [40, 54],
      iconAnchor: [20, 52],
      popupAnchor: [0, -50],
    });
  }

  /** Popup construit avec textContent (jamais innerHTML) : les notes des signalements viennent des utilisateurs. */
  private popup(title: string, lines: string[], del?: { col: string; id?: string }, edit?: () => void): HTMLElement {
    const root = document.createElement('div');
    root.className = 'ww-popup';
    const b = document.createElement('b');
    b.textContent = title;
    root.appendChild(b);
    for (const line of lines) {
      const s = document.createElement('span');
      s.textContent = line;
      root.appendChild(s);
    }
    const id = del?.id;
    if (del && id && this.isAdmin()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ww-del';
      btn.textContent = 'Supprimer';
      btn.addEventListener('click', () => void this.remove(del.col, id, title));
      if (edit) {
        const mod = document.createElement('button');
        mod.type = 'button';
        mod.className = 'ww-edit';
        mod.textContent = 'Modifier';
        mod.addEventListener('click', () => edit());
        root.appendChild(mod);
      }
      root.appendChild(btn);
    }
    return root;
  }

  private renderPoints(points: PointEauRepos[]) {
    this.layers.eau.clearLayers();
    for (const p of points) {
      const info = POINT_INFO[p.type];
      if (!info || typeof p.lat !== 'number' || typeof p.lng !== 'number') continue;
      const lines: string[] = [info.label];
      if (p.exemple) lines.push('Donnée d’exemple, à remplacer');
      L.marker([p.lat, p.lng], { icon: this.pin(info.icon, info.tone) })
        .bindPopup(this.popup(p.nom, lines, { col: COLLECTIONS.pointsEauRepos, id: p.id }))
        .addTo(this.layers.eau);
    }
  }

  private renderZones(zones: ZoneOmbre[]) {
    this.layers.ombre.clearLayers();
    const enEdition = this.zoneEdit()?.id;
    for (const z of zones) {
      if (typeof z.lat !== 'number' || typeof z.lng !== 'number') continue;
      if (z.id === enEdition) continue; // remplacée par l'aperçu pendant l'édition
      const color = scoreColor(z.score);
      const lines = [`Score d’ombre : ${z.score}/100 (estimation)`];
      if (z.exemple) lines.push('Donnée d’exemple, à remplacer');
      L.circle([z.lat, z.lng], {
        radius: z.rayon, color, weight: 1, fillColor: color, fillOpacity: 0.25,
      })
        .bindPopup(this.popup(z.nom, lines, { col: COLLECTIONS.zonesOmbre, id: z.id }, () => this.editerZone(z)))
        .addTo(this.layers.ombre);
    }
  }

  private renderSignalements(items: Signalement[]) {
    this.layers.signalements.clearLayers();
    for (const s of items) {
      const info = REPORT_UI[s.type];
      if (!info || typeof s.lat !== 'number' || typeof s.lng !== 'number') continue;
      L.marker([s.lat, s.lng], { icon: this.pin(info.icon, REPORT_PIN_TONE[s.type]) })
        .on('click', () => this.openReport(s))
        .addTo(this.layers.signalements);
    }
  }

  openReport(s: Signalement) {
    this.cancel();
    this.selectedReport.set(s);
    this.drawRing(s);
    this.map.panTo([s.lat, s.lng], { animate: true });
  }

  closeReport() {
    this.selectedReport.set(null);
    this.selRing?.remove();
    this.selRing = undefined;
  }

  /** Après chaque mise à jour des données : rafraîchit le signalement ouvert, ou le ferme s'il n'est plus actif. */
  private syncSelected(list: Signalement[]) {
    if (this.pendingFocus) {
      const hit = list.find((r) => r.id === this.pendingFocus!.id);
      if (hit) {
        this.pendingFocus = null;
        this.openReport(hit);
      }
      return;
    }
    const cur = this.selectedReport();
    if (!cur) return;
    const fresh = list.find((r) => r.id === cur.id);
    if (fresh) this.selectedReport.set(fresh);
    else {
      this.closeReport();
      this.showToast('Ce signalement n’est plus actif.');
    }
  }

  /** Anneau bleu autour de l'épingle sélectionnée (comme sur le prototype). */
  private drawRing(s: Signalement) {
    this.selRing?.remove();
    this.selRing = L.marker([s.lat, s.lng], {
      interactive: false,
      zIndexOffset: -100,
      icon: L.divIcon({ className: '', html: '<div class="sel-ring"></div>', iconSize: [76, 76], iconAnchor: [38, 48] }),
    }).addTo(this.map);
  }

  // ---------- Mode administrateur : ajouter / supprimer ----------
  startAdd() {
    if (!this.isAdmin()) return;
    this.cancel();
    this.adminMode.set('pick');
  }

  /** Relevé terrain : placer le nouveau lieu à la position GPS actuelle (repère toujours déplaçable). */
  locating = signal(false);
  async addAtMyPosition() {
    if (!this.isAdmin() || this.locating()) return;
    this.locating.set(true);
    try {
      const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
      const ll = L.latLng(pos.coords.latitude, pos.coords.longitude);
      this.setMe(ll, false);
      this.map.flyTo(ll, 18);
      this.placeDraft(ll);
      this.adminMode.set('form');
      const acc = Math.round(pos.coords.accuracy ?? 0);
      this.showToast(acc > 0
        ? `Position GPS : précision ± ${acc} m${acc > 15 ? ' (ajuste le repère si besoin)' : ''}`
        : 'Position GPS placée : ajuste le repère si besoin');
    } catch (e) {
      console.error(e);
      this.showToast('Position indisponible : autorise la localisation, ou touche la carte.');
    } finally {
      this.locating.set(false);
    }
  }

  private onMapClick(e: L.LeafletMouseEvent) {
    if (this.pickingOrigin()) {
      this.setOrigin({ name: 'Point choisi sur la carte', lat: e.latlng.lat, lng: e.latlng.lng });
      return;
    }
    if (this.selectedReport()) this.closeReport(); // un toucher sur la carte referme le détail
    if (!this.isAdmin() || this.adminMode() === 'off') return;
    this.placeDraft(e.latlng);
    this.adminMode.set('form');
  }

  private placeDraft(ll: L.LatLng) {
    this.draftPos.set(ll);
    if (this.draftMarker) {
      this.draftMarker.setLatLng(ll);
    } else {
      this.draftMarker = L.marker(ll, { draggable: true, icon: this.pin('pin', 'dark') }).addTo(this.map);
      this.draftMarker.on('dragend', () => {
        this.draftPos.set(this.draftMarker!.getLatLng());
        this.redrawDraftCircle();
      });
    }
    this.redrawDraftCircle();
  }

  private redrawDraftCircle() {
    this.draftCircle?.remove();
    this.draftCircle = undefined;
    const pos = this.draftPos();
    const d = this.draft();
    if (d.kind === 'ombre' && pos) {
      const color = scoreColor(d.score);
      this.draftCircle = L.circle(pos, {
        radius: d.rayon, color, weight: 2, fillColor: color, fillOpacity: 0.3, interactive: false,
      }).addTo(this.map);
    }
    if (d.kind === 'pluie' && pos) {
      this.draftCircle = L.circle(pos, { ...PLUIE_STYLE, radius: d.rayon, interactive: false }).addTo(this.map);
    }
  }

  setKind(kind: DraftKind) {
    // Zone de pluie : rayon par défaut plus petit (une flaque, un passage boueux)
    this.draft.update((d) => ({ ...d, kind, rayon: kind === 'pluie' ? 20 : d.kind === 'pluie' ? 80 : d.rayon }));
    this.redrawDraftCircle();
  }

  setNom(ev: Event) {
    const nom = String((ev as CustomEvent).detail?.value ?? '');
    this.draft.update((d) => ({ ...d, nom }));
  }

  setRayon(ev: Event) {
    const rayon = Number((ev as CustomEvent).detail?.value ?? 80);
    this.draft.update((d) => ({ ...d, rayon }));
    this.redrawDraftCircle();
  }

  setScore(ev: Event) {
    const score = Number((ev as CustomEvent).detail?.value ?? 70);
    this.draft.update((d) => ({ ...d, score }));
    this.redrawDraftCircle();
  }

  cancel() {
    this.draftMarker?.remove();
    this.draftMarker = undefined;
    this.draftCircle?.remove();
    this.draftCircle = undefined;
    this.draftPos.set(null);
    this.draft.set({ kind: 'eau', nom: '', rayon: 80, score: 70 });
    this.adminError.set('');
    this.adminMode.set('off');
  }

  async save() {
    const pos = this.draftPos();
    const d = this.draft();
    const nom = d.nom.trim();
    if (!pos) return;
    if (!nom) {
      this.adminError.set('Donne un nom à ce lieu.');
      return;
    }
    const lat = Number(pos.lat.toFixed(6));
    const lng = Number(pos.lng.toFixed(6));

    this.saving.set(true);
    this.adminError.set('');
    try {
      if (d.kind === 'pluie') {
        await this.zonesPluieSvc.ajouter({ nom, lat, lng, rayon: d.rayon });
        this.cancel();
        return;
      }
      await runInInjectionContext(this.injector, () =>
        d.kind === 'ombre'
          ? addDoc(collection(this.firestore, COLLECTIONS.zonesOmbre), {
              nom, lat, lng, rayon: d.rayon, score: d.score, source: 'manuel', updatedAt: serverTimestamp(),
            })
          : addDoc(collection(this.firestore, COLLECTIONS.pointsEauRepos), {
              nom, type: d.kind, lat, lng, verifieLe: serverTimestamp(),
            }),
      );
      this.cancel();
    } catch (e) {
      console.error(e);
      const code = (e as { code?: string })?.code ?? '';
      this.adminError.set(
        code === 'permission-denied'
          ? 'Refusé par la base : ce compte n’est pas reconnu comme administrateur (email non vérifié ?).'
          : 'Enregistrement impossible : ' + (code || (e as Error)?.message || 'erreur inconnue'),
      );
    } finally {
      this.saving.set(false);
    }
  }

  // ---------- Admin : modifier une zone d'ombre existante ----------
  private readonly zonesSvc = inject(ZonesService);
  zoneEdit = signal<(ZoneEdition & { id: string }) | null>(null);
  zoneErreur = signal('');
  zoneSaving = signal(false);
  /** Aperçu de l'édition : cercle en pointillés et repère à glisser pour déplacer la zone. */
  private zoneApercu?: L.Circle;
  private zoneRepere?: L.Marker;

  /** Redessine l'aperçu ; la zone d'origine est masquée pendant l'édition (voir renderZones). */
  private dessinerApercuZone() {
    const z = this.zoneEdit();
    if (!z) {
      this.zoneApercu?.remove();
      this.zoneRepere?.remove();
      this.zoneApercu = this.zoneRepere = undefined;
      return;
    }
    const color = scoreColor(z.score);
    if (!this.zoneApercu) {
      this.zoneApercu = L.circle([z.lat, z.lng], {
        radius: z.rayon, color, weight: 2, dashArray: '6 6', fillColor: color, fillOpacity: 0.3, interactive: false,
      }).addTo(this.map);
    } else {
      this.zoneApercu.setLatLng([z.lat, z.lng]).setRadius(z.rayon).setStyle({ color, fillColor: color });
    }
    if (!this.zoneRepere) {
      this.zoneRepere = L.marker([z.lat, z.lng], { draggable: true, icon: this.pin('pin', 'dark') }).addTo(this.map);
      this.zoneRepere.on('drag', () => {
        const ll = this.zoneRepere!.getLatLng();
        this.zoneApercu?.setLatLng(ll);
      });
      this.zoneRepere.on('dragend', () => {
        const ll = this.zoneRepere!.getLatLng();
        this.majZone({ lat: ll.lat, lng: ll.lng });
      });
    } else {
      this.zoneRepere.setLatLng([z.lat, z.lng]);
    }
  }

  editerZone(z: ZoneOmbre) {
    if (!z.id || !this.isAdmin()) return;
    this.map.closePopup();
    this.cancel();
    this.closeReport();
    this.zoneErreur.set('');
    this.zoneEdit.set({ id: z.id, nom: z.nom, rayon: z.rayon, score: z.score, lat: z.lat, lng: z.lng });
    this.renderZones(this.lastZones);
    this.dessinerApercuZone();
    this.map.flyTo([z.lat, z.lng], Math.max(this.map.getZoom(), 17));
  }

  majZone(patch: Partial<ZoneEdition>) {
    this.zoneEdit.update((z) => (z ? { ...z, ...patch } : z));
    this.dessinerApercuZone();
  }

  zoneNum(ev: Event): number {
    return Number((ev as CustomEvent).detail?.value ?? 0);
  }

  zoneTexte(ev: Event): string {
    return String((ev as CustomEvent).detail?.value ?? '');
  }

  annulerZone() {
    this.zoneEdit.set(null);
    this.zoneErreur.set('');
    this.dessinerApercuZone();
    this.renderZones(this.lastZones);
  }

  async enregistrerZone() {
    const z = this.zoneEdit();
    if (!z || this.zoneSaving()) return;
    const err = validerZone(z);
    if (err) { this.zoneErreur.set(err); return; }
    this.zoneSaving.set(true);
    this.zoneErreur.set('');
    try {
      await this.zonesSvc.modifier(z.id, z);
      this.zoneEdit.set(null);
      this.dessinerApercuZone();
      this.renderZones(this.lastZones);
      this.showToast('Zone d’ombre mise à jour');
    } catch (e) {
      console.error(e);
      const code = (e as { code?: string })?.code ?? '';
      this.zoneErreur.set(
        code === 'permission-denied'
          ? 'Refusé par la base : ce compte n’est pas reconnu comme administrateur.'
          : code === 'not-found' ? 'Cette zone a été supprimée entre-temps.'
          : 'Enregistrement impossible : ' + (code || (e as Error)?.message || 'erreur inconnue'),
      );
    } finally {
      this.zoneSaving.set(false);
    }
  }

  private async remove(col: string, id: string, nom: string) {
    if (!confirm(`Supprimer « ${nom} » ?`)) return;
    try {
      await runInInjectionContext(this.injector, () => deleteDoc(doc(this.firestore, col, id)));
      this.map.closePopup();
    } catch (e) {
      console.error(e);
      alert('Suppression refusée : compte non administrateur ?');
    }
  }

  // ---------- Écran 3 : destination et heure de départ ----------
  openSearch() {
    this.closeReport();
    // Heure de départ restée dans le passé (page ouverte depuis longtemps) : on revient à « Maintenant »
    this.now.set(this.demo.maintenant());
    if (this.hour() < this.nowFrac() - 1 / 60 || this.hour() > this.nowFrac() + CartePage.PLAGE) {
      this.hour.set(this.nowFrac());
      this.hourChoice.set('now');
    }
    this.view.set('search');
    this.refreshNearby();
    setTimeout(() => this.searchInput?.nativeElement.focus(), 150);
  }

  closeSearch() {
    if (this.searchTarget() === 'origin') { this.finishOrigin(); return; }
    this.view.set('map');
    this.query.set('');
    this.results.set([]);
    this.searched.set(false);
  }

  /** Hors ligne : pas de recherche d'adresse (Nominatim) ; lieux récents et points d'eau restent proposés. */
  readonly connexion = inject(ConnexionService);

  onQuery(value: string) {
    this.query.set(value);
    clearTimeout(this.searchTimer);
    if (value.trim().length < 3 || !this.connexion.enLigne()) {
      this.results.set([]);
      this.searched.set(false);
      return;
    }
    this.searchTimer = setTimeout(() => void this.search(), 600);
  }

  async search() {
    const q = this.query().trim();
    if (q.length < 3) return;
    this.searching.set(true);
    this.searched.set(false);

    // Recherche limitée à ~4 km autour de la zone pilote (Nominatim / OpenStreetMap)
    const { lat, lng } = WALKWISE.pilotZone.center;
    const d = 0.04;
    const url =
      'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=tn&accept-language=fr&bounded=1' +
      `&viewbox=${lng - d},${lat + d},${lng + d},${lat - d}&q=${encodeURIComponent(q)}`;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as Array<{ place_id: number; display_name: string; lat: string; lon: string }>;
      // Ignorer une réponse arrivée après que la saisie a changé
      if (q !== this.query().trim()) return;
      this.results.set(
        data.map((r) => ({ id: r.place_id, name: r.display_name, lat: Number(r.lat), lng: Number(r.lon) })),
      );
    } catch (e) {
      console.error('Recherche impossible', e);
      this.results.set([]);
    } finally {
      this.searching.set(false);
      this.searched.set(true);
    }
  }

  // ---------- Point de départ ----------

  /** Ouvre le panneau de recherche pour choisir le départ (depuis l'écran 3 ou le comparateur). */
  openOriginSearch(from: 'search' | 'routes') {
    this.originReturn = from;
    this.searchTarget.set('origin');
    this.query.set('');
    this.results.set([]);
    this.searched.set(false);
    this.view.set('search');
    this.refreshNearby();
    setTimeout(() => this.searchInput?.nativeElement.focus(), 150);
  }

  /** Un lieu touché dans la liste : destination ou départ selon le mode du panneau. */
  choosePlace(d: Dest) {
    if (this.searchTarget() === 'origin') {
      this.setOrigin({ name: this.shortName(d.name), lat: d.lat, lng: d.lng });
    } else {
      void this.startRoute(d);
    }
  }

  useGpsOrigin() {
    this.customOrigin.set(null);
    this.finishOrigin(true);
  }

  startPickOrigin() {
    this.pickingOrigin.set(true);
    if (this.view() === 'routes') this.routeLayer.clearLayers();
    setTimeout(() => this.map.invalidateSize(), 0);
  }

  cancelPickOrigin() {
    this.pickingOrigin.set(false);
    if (this.view() === 'routes') this.draw();
  }

  private setOrigin(d: Dest) {
    this.pickingOrigin.set(false);
    this.customOrigin.set(d);
    this.finishOrigin(true);
  }

  /** Revient à l'écran d'où l'on venait ; recalcule les itinéraires si le départ a changé. */
  private finishOrigin(changed = false) {
    this.searchTarget.set('dest');
    this.query.set('');
    this.results.set([]);
    this.searched.set(false);
    const d = this.dest();
    if (this.originReturn === 'routes' && d) {
      if (changed) void this.startRoute(d);
      else { this.view.set('routes'); this.draw(); }
    } else {
      this.view.set('search');
    }
  }

  shortName(full: string): string {
    return full.split(',')[0].trim();
  }

  subName(full: string): string {
    const parts = full.split(',').map((s) => s.trim());
    return parts.slice(1, 3).join(', ');
  }

  private loadRecents(): Dest[] {
    try {
      const v = JSON.parse(localStorage.getItem(RECENTS_KEY) ?? '[]') as Dest[];
      return Array.isArray(v) ? v.filter((d) => typeof d.lat === 'number' && typeof d.lng === 'number').slice(0, 5) : [];
    } catch {
      return [];
    }
  }

  private saveRecent(d: Dest) {
    const list = [d, ...this.recents().filter((r) => r.name !== d.name)].slice(0, 5);
    this.recents.set(list);
    try { localStorage.setItem(RECENTS_KEY, JSON.stringify(list)); } catch { /* ignoré */ }
  }

  private refreshNearby() {
    const from = this.meLL ?? L.latLng(WALKWISE.pilotZone.center.lat, WALKWISE.pilotZone.center.lng);
    this.nearby.set(
      this.lastPoints
        .filter((p) => typeof p.lat === 'number' && typeof p.lng === 'number')
        .map((p) => ({
          name: p.nom,
          lat: p.lat,
          lng: p.lng,
          icon: POINT_INFO[p.type]?.icon ?? 'drop',
          tone: POINT_INFO[p.type]?.tone ?? 'blue',
          dist: haversine({ lat: from.lat, lng: from.lng }, p),
        }))
        .sort((a, b) => a.dist - b.dist)
        .slice(0, 3),
    );
  }

  fmtDist(m: number): string {
    return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`;
  }

  /** Heure de départ choisie par les puces de l'écran 3. */
  chooseHour(choice: HourChoice) {
    this.now.set(this.demo.maintenant());
    this.hourChoice.set(choice);
    if (choice === 'now') this.hour.set(this.nowFrac());
    else if (choice === 'p2') this.hour.set(this.nowFrac() + 2);
    else if (choice === 'p4') this.hour.set(this.nowFrac() + 4);
  }

  onOtherHour(ev: Event) {
    this.hour.set(Number((ev.target as HTMLSelectElement).value));
  }

  /** « 18 h 12 », ou « 3 h 05 (demain) » au-delà de minuit. */
  hourLabel(h: number, demain = false): string {
    const tot = Math.round(h * 60);
    const hh = Math.floor(tot / 60) % 24, mm = tot % 60;
    return `${hh} h ${String(mm).padStart(2, '0')}${demain && tot >= 24 * 60 ? ' (demain)' : ''}`;
  }

  // ---------- Mode nuit : du coucher au lever du soleil ----------
  /** Soleil sous l'horizon (même seuil que le score d'ombre) à l'heure donnée, au centre de la zone pilote. */
  private isNightAt(h: number): boolean {
    const { lat, lng } = WALKWISE.pilotZone.center;
    return soleil(dateAt(h, this.now()), lat, lng).altitude < ALTITUDE_MIN;
  }
  /**
   * Obscurité de la carte, de 0 à 1, selon la hauteur du soleil : rien au-dessus de 6°, nuit complète
   * sous -6° (fin du crépuscule civil). Varie à la minute avec le curseur : transition graduelle.
   */
  nightLevel = computed(() => {
    const { lat, lng } = WALKWISE.pilotZone.center;
    const h = this.view() === 'routes' ? this.hour() : this.nowFrac();
    const alt = (soleil(dateAt(h, this.now()), lat, lng).altitude * 180) / Math.PI;
    const t = Math.min(1, Math.max(0, (6 - alt) / 12));
    return t * t * (3 - 2 * t); // adoucie aux deux extrémités
  });
  /** Nuit sur la carte : à l'heure de départ choisie (itinéraires), sinon maintenant. */
  nightMode = computed(() =>
    this.view() === 'routes' ? (this.plan()?.night ?? this.isNightAt(this.hour())) : this.isNightAt(this.now().getHours() + this.now().getMinutes() / 60));
  /** Heure du prochain lever du soleil après l'heure choisie, ex. « 7 h 48 ». */
  sunrise = computed(() => {
    const { lat, lng } = WALKWISE.pilotZone.center;
    const from = dateAt(this.view() === 'routes' ? this.hour() : this.nowFrac(), this.now());
    let t = SunCalc.getTimes(from, lat, lng).sunrise;
    if (t.getTime() <= from.getTime()) t = SunCalc.getTimes(new Date(from.getTime() + 86_400_000), lat, lng).sunrise;
    return `${t.getHours()} h ${String(t.getMinutes()).padStart(2, '0')}`;
  });

  // ---------- Écran 4 : comparateur d'itinéraires ----------
  async startRoute(d: Dest) {
    const dest: Dest = { name: this.shortName(d.name), lat: d.lat, lng: d.lng };
    this.saveRecent(dest);
    this.dest.set(dest);
    this.query.set('');
    this.results.set([]);
    this.searched.set(false);
    this.plan.set(null);
    this.routeNote.set('');
    this.userPicked = false;
    this.syncMapMode();
    this.view.set('routes');
    this.applyLayers();
    this.loadingRoute.set(true);
    this.cancel();

    const o = await this.getOrigin();
    if (!o) {
      // Sans GPS ni départ choisi : on demande le point de départ au lieu d'en inventer un
      this.loadingRoute.set(false);
      this.showToast('Position non partagée : choisissez votre point de départ.');
      this.openOriginSearch('routes');
      return;
    }
    this.origin = o;
    this.fitPending = true;
    this.sheetCollapsed.set(false);
    // À contourner par temps de pluie : zones de flaques et de boue, inondations signalées (rayon 30 m)
    const aEviter = [
      ...this.lastZonesPluie.map((z) => ({ lat: z.lat, lng: z.lng, rayon: z.rayon })),
      ...this.currentFloods().map((f) => ({ lat: f.lat, lng: f.lng, rayon: 30 })),
    ];
    const res = await this.routing.fetchCandidates(this.origin, dest, this.lastZones, aEviter);
    this.cands = res.cands;
    this.estimated.set(res.estimated);
    this.routeNote.set(res.error ?? '');
    this.loadingRoute.set(false);
    this.recompute();
  }

  private async getOrigin(): Promise<LL | null> {
    const custom = this.customOrigin();
    if (custom) { this.originName.set(custom.name); return { lat: custom.lat, lng: custom.lng }; }
    if (this.meLL) { this.originName.set('Ma position'); return { lat: this.meLL.lat, lng: this.meLL.lng }; }
    try {
      const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 5000 });
      const ll = L.latLng(pos.coords.latitude, pos.coords.longitude);
      this.setMe(ll, false);
      this.originName.set('Ma position');
      return { lat: ll.lat, lng: ll.lng };
    } catch {
      return null; // position non partagée : on ne suppose pas un point de départ
    }
  }

  private currentFloods(): Signalement[] {
    return this.lastSignalements.filter((s) => s.type === 'inondation');
  }

  /** Le mode a changé (menu Démo, curseur d'heure, nouvelles prévisions) : carte et choix d'itinéraire suivent. */
  private onModeChange() {
    this.syncMapMode();
    if (this.view() !== 'routes') return;
    this.fitPending = true;
    this.userPicked = false;
    this.recompute();
  }

  private syncMapMode() {
    const el = this.mapEl.nativeElement;
    el.classList.toggle('mode-pluie', this.mode() === 'pluie');
    el.classList.toggle('mode-canicule', this.mode() === 'canicule');
  }

  /**
   * Curseur continu (à la minute). L'heure et l'obscurité de la carte suivent le doigt immédiatement ;
   * le recalcul des itinéraires et des ombres (plus coûteux) est fait au plus toutes les 120 ms, puis une
   * dernière fois au relâchement.
   */
  private hourTimer: ReturnType<typeof setTimeout> | null = null;
  private hourLast = 0;
  onHour(ev: Event) {
    const v = Number((ev as CustomEvent).detail?.value);
    if (!Number.isFinite(v)) return;
    this.hour.set(this.nowFrac() + v / 60);
    const wait = 120 - (Date.now() - this.hourLast);
    if (wait <= 0) {
      this.hourLast = Date.now();
      this.recompute();
    } else if (!this.hourTimer) {
      this.hourTimer = setTimeout(() => {
        this.hourTimer = null;
        this.hourLast = Date.now();
        this.recompute();
      }, wait);
    }
  }

  pick(which: 'short' | 'best') {
    this.userPicked = true;
    this.selected.set(which);
    this.draw();
  }

  private ctx(): Ctx {
    return {
      zones: this.lastZones,
      points: this.lastPoints,
      floods: this.currentFloods(),
      zonesPluie: this.lastZonesPluie,
      hour: this.hour(),
      mode: this.mode(),
      date: dateAt(this.hour(), this.now()),
      ombre: this.ombre.index(),
      cloud: this.wx().live || this.wx().sim ? this.wx().cloud : undefined,
      speed: this.prefs.vitesse(),
    };
  }

  private recompute() {
    if (!this.cands.length) return;
    const plan = this.routing.choose(this.cands, this.ctx());
    this.plan.set(plan);
    this.floodCount.set(this.currentFloods().length);
    if (!this.userPicked) {
      const wantShade = this.prefs.shadePriority() || this.mode() !== 'normal';
      this.selected.set(wantShade ? plan.recommended : 'short');
    }
    this.draw();
  }

  private draw() {
    this.routeLayer.clearLayers();
    const plan = this.plan();
    const dest = this.dest();
    if (!plan || !dest || !this.origin) return;
    const rain = this.isRain();
    const sel = this.selected();
    const bounds = L.latLngBounds([[this.origin.lat, this.origin.lng], [dest.lat, dest.lng]]);

    // Ombre projetée (zones) ou zones basses inondées selon le mode
    if (rain) {
      for (const f of this.currentFloods()) {
        L.circle([f.lat, f.lng], {
          radius: 30, color: '#1D4ED8', weight: 2, dashArray: '5 5', fillColor: '#3B82F6', fillOpacity: 0.45, interactive: false,
        }).addTo(this.routeLayer);
      }
    } else {
      for (const z of this.lastZones) {
        L.circle([z.lat, z.lng], {
          radius: z.rayon, stroke: false, fillColor: '#6B7280', fillOpacity: Math.max(0.08, (z.score / 100) * 0.3), interactive: false,
        }).addTo(this.routeLayer);
      }
      // Ombres portées calculées (bâtiments, arbres) autour des tracés, à l'heure choisie
      if (!plan.night) {
        const zone = L.latLngBounds([[this.origin.lat, this.origin.lng], [dest.lat, dest.lng]]);
        for (const e of [plan.short, plan.best]) for (const c of e.coords) zone.extend([c.lat, c.lng]);
        this.drawShadows(zone.pad(0.15));
      }
    }

    // Tracés : le non sélectionné d'abord, le sélectionné par-dessus
    const items: { key: 'short' | 'best'; e: Evaluated }[] = [{ key: 'short', e: plan.short }];
    if (!plan.same) items.push({ key: 'best', e: plan.best });
    items.sort((a, b) => (a.key === sel ? 1 : 0) - (b.key === sel ? 1 : 0));

    for (const { key, e } of items) {
      const active = key === sel || plan.same;
      let color = '#6B7280';
      let dash: string | undefined;
      let tag = '';
      let tone = '';
      if (rain) {
        if (e.risque > 0) { color = '#EF4444'; dash = '10 8'; tag = e.flooded > 0 ? ' · inondé' : ' · boue'; tone = 'bad'; }
        else { color = '#16A34A'; tag = ' · à sec'; tone = 'good'; }
      } else if (key === 'best' || plan.same) {
        color = '#16A34A';
        tag = e.shade >= 0.5 && !plan.night ? ' · ombre' : '';
        tone = 'good';
      }
      const latlngs = e.coords.map((c) => [c.lat, c.lng] as [number, number]);
      L.polyline(latlngs, { color: '#fff', weight: active ? 11 : 9, opacity: 0.9, interactive: false }).addTo(this.routeLayer);
      const line = L.polyline(latlngs, {
        color, weight: active ? 7 : 5, opacity: active ? 1 : 0.7, dashArray: dash, lineCap: 'round', lineJoin: 'round',
      }).addTo(this.routeLayer);
      line.on('click', () => this.pick(key));
      const at = pointAt(e.coords, key === 'short' ? 0.42 : 0.6);
      L.marker([at.lat, at.lng], {
        interactive: false,
        icon: L.divIcon({
          className: '',
          html: `<div class="rlabel ${tone}">${this.minutes(e.duration)} min${tag}</div>`,
          iconSize: [0, 0],
        }),
      }).addTo(this.routeLayer);
      bounds.extend(latlngs);
    }

    // Points d'eau sur le tracé choisi (mode canicule)
    if (this.mode() === 'canicule') {
      const chosen = sel === 'short' ? plan.short : plan.best;
      for (const p of this.lastPoints) {
        if (p.type === 'eau' && distToPolyline(p, chosen.coords) <= 50) {
          L.marker([p.lat, p.lng], { icon: this.pin('drop', 'blue'), interactive: false }).addTo(this.routeLayer);
        }
      }
    }

    L.marker([this.origin.lat, this.origin.lng], {
      interactive: false,
      icon: L.divIcon({ className: '', html: '<div class="origin-dot"></div>', iconSize: [20, 20], iconAnchor: [10, 10] }),
    }).addTo(this.routeLayer);
    L.marker([dest.lat, dest.lng], { icon: this.pin('pin', 'dark'), interactive: false }).addTo(this.routeLayer);

    // Recadrage seulement quand les tracés changent (nouvelle destination, nouveau départ, mode) :
    // pas à chaque mouvement du curseur d'heure, sinon la carte saute pendant le glissement.
    if (this.fitPending) {
      this.fitPending = false;
      const bas = this.sheetCollapsed() ? 130 : 380;
      this.map.fitBounds(bounds, { paddingTopLeft: [30, 210], paddingBottomRight: [30, bas], maxZoom: 18 });
    }
  }
  private fitPending = true;

  backFromRoutes() {
    this.routeLayer.clearLayers();
    this.syncMapMode();
    this.plan.set(null);
    this.cands = [];
    this.view.set('map');
    this.applyLayers();
    setTimeout(() => this.map.invalidateSize(), 0);
  }

  minutes(seconds: number): number {
    return Math.max(1, Math.round(seconds / 60));
  }

  km(meters: number): string {
    return (meters / 1000).toFixed(1).replace('.', ',');
  }

  shadePct(e: Evaluated): number {
    return e.night ? 0 : Math.round(e.shade * 100);
  }

  /** Part (%) de l'itinéraire sélectionné où l'ombre est réellement calculée. */
  calcPct(p: Plan): number {
    const e = this.selected() === 'short' ? p.short : p.best;
    return Math.round(e.calc * 100);
  }

  ombreChargee = computed(() => this.ombre.etat() === 'charge');

  /** Ombres portées des bâtiments et des arbres à l'heure choisie (dessin sur canvas : des centaines de polygones). */
  private shadowRenderer?: L.Canvas;
  private attrib?: L.Control.Attribution;
  private drawShadows(bounds: L.LatLngBounds) {
    const idx = this.ombre.index();
    if (!idx || !this.origin) return;
    const s = soleil(dateAt(this.hour(), this.now()), this.origin.lat, this.origin.lng);
    const o = idx.ombresPortees(
      { sud: bounds.getSouth(), ouest: bounds.getWest(), nord: bounds.getNorth(), est: bounds.getEast() }, s,
    );
    const style = { renderer: this.shadowRenderer, pane: 'ombres', stroke: false, fillColor: '#111827', fillOpacity: 1, interactive: false };
    for (const poly of o.bats) L.polygon(poly, style).addTo(this.routeLayer);
    for (const a of o.arbres) L.circle([a.lat, a.lng], { ...style, radius: a.r }).addTo(this.routeLayer);
  }

  // ---------- Navigation guidée (écran 5) ----------
  nav = signal<NavState | null>(null);
  navRoute = signal<Evaluated | null>(null);
  navDone = signal<{ minutes: number; shade: number } | null>(null);
  private tracker?: RouteTracker;
  private navProfile: { d: number; s: number }[] = [];
  private navStartedAt = 0;
  private navWatch: string | null = null;
  private navSim: ReturnType<typeof setInterval> | null = null;
  private navSimDist = 0;
  private navLayer = L.layerGroup();
  private navDoneLine?: L.Polyline;
  private navMarker?: L.Marker;
  /** Vitesse de la marche simulée (menu Démo) : un trajet d'1 km dure environ 2 min. */
  static readonly SIM_VITESSE = 8; // m/s
  /** Heure d'arrivée estimée, ex. « 13 h 42 ». */
  navEta = computed(() => {
    const n = this.nav();
    if (!n) return '';
    const t = new Date(this.now().getTime() + (n.remaining / this.prefs.vitesse()) * 1000);
    return `${t.getHours()} h ${String(t.getMinutes()).padStart(2, '0')}`;
  });
  /** Part d'ombre des 200 prochains mètres. */
  navShadeAhead = computed(() => {
    const n = this.nav();
    if (!n || !this.navProfile.length) return null;
    const pts = this.navProfile.filter((p) => p.d >= n.progress && p.d <= n.progress + 200);
    if (!pts.length) return null;
    return Math.round((pts.reduce((a, p) => a + p.s, 0) / pts.length) * 100);
  });
  /** Rotation de la flèche selon la manœuvre. */
  manoeuvreAngle(m: Manoeuvre | undefined): number {
    const a: Record<string, number> = {
      straight: 0, depart: 0, 'slight-right': 45, right: 90, 'sharp-right': 135, uturn: 180,
      'sharp-left': -135, left: -90, 'slight-left': -45, roundabout: 90,
    };
    return a[m ?? 'straight'] ?? 0;
  }
  readonly fmtDistance = fmtDistance;

  startNavigation() {
    const p = this.plan();
    if (!p || !this.origin) return;
    const route = this.selected() === 'short' ? p.short : p.best;
    const steps = route.steps?.length ? route.steps : stepsFromGeometry(route.coords);
    this.tracker = new RouteTracker(route.coords, steps);
    this.navProfile = this.routing.shadeProfile(route, this.ctx());
    this.navRoute.set(route);
    this.navDone.set(null);
    this.navStartedAt = Date.now();
    this.view.set('nav');
    this.applyLayers();
    this.routeLayer.clearLayers();
    this.meMarker?.remove(); // le point de navigation remplace le point « Ma position »
    this.drawNav(route);
    this.onNavPosition(route.coords[0]);
    this.map.setView([route.coords[0].lat, route.coords[0].lng], 18);
    if (this.demoWalk()) this.startSimWalk();
    else void this.startGpsWatch();
  }

  private drawNav(route: Evaluated) {
    this.navLayer.clearLayers().addTo(this.map);
    const ll = route.coords.map((c) => [c.lat, c.lng] as [number, number]);
    const color = this.isRain() ? '#2563EB' : '#16A34A';
    L.polyline(ll, { color: '#fff', weight: 13, opacity: 0.95, interactive: false }).addTo(this.navLayer);
    L.polyline(ll, { color, weight: 8, interactive: false }).addTo(this.navLayer);
    this.navDoneLine = L.polyline([], { color: '#9CA3AF', weight: 8, interactive: false }).addTo(this.navLayer);
    const end = route.coords[route.coords.length - 1];
    L.marker([end.lat, end.lng], { icon: this.pin('pin', 'dark'), interactive: false }).addTo(this.navLayer);
    this.navMarker = L.marker([route.coords[0].lat, route.coords[0].lng], {
      interactive: false, zIndexOffset: 1000,
      icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [56, 56], iconAnchor: [28, 28] }),
    }).addTo(this.navLayer);
  }

  private onNavPosition(p: LL) {
    if (!this.tracker) return;
    const s = this.tracker.locate(p);
    this.nav.set(s);
    this.navMarker?.setLatLng([p.lat, p.lng]);
    // Partie déjà parcourue en gris
    const done: [number, number][] = [];
    for (let i = 0; i < this.tracker.coords.length && this.tracker.cum[i] <= s.progress; i++) {
      done.push([this.tracker.coords[i].lat, this.tracker.coords[i].lng]);
    }
    done.push([s.snapped.lat, s.snapped.lng]);
    this.navDoneLine?.setLatLngs(done);
    this.map.panTo([p.lat, p.lng], { animate: true, duration: 0.4 });
    if (s.arrived) this.finishNavigation();
  }

  private startSimWalk() {
    this.navSimDist = 0;
    const pas = 0.5; // s
    this.navSim = setInterval(() => {
      if (!this.tracker) return;
      this.navSimDist = Math.min(this.tracker.total, this.navSimDist + CartePage.SIM_VITESSE * pas);
      this.onNavPosition(this.tracker.pointAt(this.navSimDist));
    }, pas * 1000);
  }

  private async startGpsWatch() {
    try {
      this.navWatch = await Geolocation.watchPosition({ enableHighAccuracy: true, timeout: 15000, maximumAge: 2000 }, (pos, err) => {
        if (err || !pos) return;
        this.onNavPosition({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      });
    } catch (e) {
      console.error(e);
      this.showToast('Position indisponible : activez la localisation, ou la marche simulée (menu Démo).');
    }
  }

  private stopNavSources() {
    if (this.navSim) { clearInterval(this.navSim); this.navSim = null; }
    if (this.navWatch) { void Geolocation.clearWatch({ id: this.navWatch }); this.navWatch = null; }
  }

  private finishNavigation() {
    this.stopNavSources();
    const r = this.navRoute();
    this.navDone.set({
      minutes: Math.max(1, Math.round((Date.now() - this.navStartedAt) / 60000)),
      shade: r ? Math.round(r.shade * 100) : 0,
    });
  }

  /** Recalcul depuis la position actuelle (quand on s'est éloigné du tracé). */
  recalcFromHere() {
    const n = this.nav();
    const d = this.dest();
    if (!n || !d) return;
    const here = this.navMarker?.getLatLng();
    this.stopNav(false);
    if (here) { this.customOrigin.set(null); this.setMe(here, false); }
    void this.startRoute(d);
  }

  stopNav(backToRoutes = true) {
    this.stopNavSources();
    this.navLayer.clearLayers();
    this.navLayer.remove();
    this.tracker = undefined;
    this.nav.set(null);
    this.navDone.set(null);
    this.navRoute.set(null);
    if (this.meLL) this.setMe(this.meLL, false);
    if (backToRoutes) {
      this.view.set('routes');
      this.fitPending = true;
      this.draw();
    }
  }

  /** Simulation de marche activée pendant une navigation : on bascule de source sans recommencer. */
  private syncNavSource() {
    if (this.view() !== 'nav' || this.navDone() || !this.tracker) return;
    this.stopNavSources();
    if (this.demoWalk()) {
      this.startSimWalk();
      this.navSimDist = this.nav()?.progress ?? 0;
    } else {
      void this.startGpsWatch();
    }
  }

  // ---------- Feuille des itinéraires repliable ----------
  sheetCollapsed = signal(false);
  grabY: number | null = null;
  grabStart(ev: PointerEvent) {
    this.grabY = ev.clientY;
    (ev.target as HTMLElement).setPointerCapture?.(ev.pointerId);
  }
  grabEnd(ev: PointerEvent) {
    if (this.grabY === null) return;
    const dy = ev.clientY - this.grabY;
    this.grabY = null;
    if (dy > 30) this.setSheetCollapsed(true);        // glissé vers le bas : réduire
    else if (dy < -30) this.setSheetCollapsed(false); // glissé vers le haut : agrandir
    else this.toggleSheet();                          // simple toucher
  }
  toggleSheet() { this.setSheetCollapsed(!this.sheetCollapsed()); }
  private setSheetCollapsed(v: boolean) {
    if (v === this.sheetCollapsed()) return;
    this.sheetCollapsed.set(v);
    // Recadrer les tracés sur la place libérée (ou reprise) par la feuille
    this.fitPending = true;
    setTimeout(() => { this.map.invalidateSize(); this.draw(); }, 0);
  }

  // ---------- Menu Démo (pour le jury : ce que l'utilisateur ne voit pas) ----------
  demoOpen = signal(false);
  demoWalk = signal(false);
  /** Libellé du bouton : « Démo », ou « Démo · Pluie » quand une simulation est active. */
  demoLabel = computed(() => {
    const parts: string[] = [];
    const m = this.demo.meteo();
    if (m === 'normale') parts.push('Temps normal');
    if (m === 'pluie') parts.push('Pluvieux');
    if (m === 'chaude') parts.push('Chaud');
    if (this.demo.moment() === 'jour') parts.push('Jour');
    if (this.demo.moment() === 'nuit') parts.push('Nuit');
    if (this.demoWalk()) parts.push('Marche simulée');
    return parts.length ? `Démo · ${parts.join(' · ')}` : 'Démo';
  });
  demoActive = computed(() => this.demo.actif() || this.demoWalk());

  /** Téléphone relié aux émulateurs de l'ordinateur : l'adresse de l'ordinateur est modifiable ici. */
  readonly devHostEditable = Capacitor.isNativePlatform() && useEmulators();
  devHostValue = devHost();
  applyDevHost(v: string) {
    setDevHost(v);
    location.reload(); // Firebase se reconnecte au démarrage avec la nouvelle adresse
  }

  setDemoMeteo(m: DemoMeteo) {
    this.demo.meteo.set(m);
  }

  private readonly alertesPluie = inject(AlertesPluieService);
  async testerAlertePluie() {
    this.showToast(await this.alertesPluie.tester());
  }

  /** Remet tout en réel (météo, heure, marche simulée). */
  demoReinitialiser() {
    this.demo.meteo.set('reelle');
    this.demo.setMoment('reel');
    if (this.demoWalk()) this.toggleDemoWalk();
  }

  toggleDemoWalk() {
    this.demoWalk.update((v) => !v);
    this.syncNavSource();
  }

  private showToast(msg: string) {
    this.toast.set(msg);
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toast.set(''), 3500);
  }

  // ---------- Position ----------
  private setMe(ll: L.LatLng, fly: boolean) {
    this.meLL = ll;
    this.meLLSig.set({ lat: ll.lat, lng: ll.lng });
    this.meMarker?.remove();
    this.meMarker = L.marker(ll, {
      interactive: false,
      icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [56, 56], iconAnchor: [28, 28] }),
    }).addTo(this.map);
    if (fly) this.map.flyTo(ll, 17);
  }

  async locate() {
    this.locError.set('');
    try {
      const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 10000 });
      this.setMe(L.latLng(pos.coords.latitude, pos.coords.longitude), true);
      this.refreshNearby();
    } catch (e) {
      console.error(e);
      this.locError.set('Position indisponible : autorise la localisation.');
      setTimeout(() => this.locError.set(''), 4000);
    }
  }

  goReport() {
    this.router.navigateByUrl('/tabs/signaler');
  }

  goMeteo() {
    this.router.navigateByUrl('/tabs/meteo');
  }
}
