import {
  Component, ElementRef, EnvironmentInjector, OnDestroy, OnInit, ViewChild,
  computed, effect, inject, runInInjectionContext, signal, untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import { IonButton, IonChip, IonContent, IonInput, IonLabel, IonRange } from '@ionic/angular';
import * as L from 'leaflet';
import { Observable, Subscription } from 'rxjs';
import {
  Firestore, Timestamp, addDoc, collection, collectionData, deleteDoc, doc, query, serverTimestamp, where,
} from '@angular/fire/firestore';
import { Geolocation } from '@capacitor/geolocation';
import { WALKWISE } from '../../core/walkwise.config';
import { AuthService } from '../../core/auth.service';
import { COLLECTIONS, PointEauRepos, ReportType, Signalement, ZoneOmbre } from '../../core/models';
import { IconName, svg } from '../../core/icons';
import { WwIconComponent } from '../../core/ww-icon.component';
import { REPORT_UI, ReportService, isRemoved } from '../../core/report.service';
import { ReportSheetComponent } from './report-sheet.component';
import { PrefsService } from '../../core/prefs.service';
import { Mode, WeatherService } from '../../core/weather.service';
import {
  Candidate, Evaluated, ItineraryService, LL, Plan, haversine, pointAt, distToPolyline,
} from '../../core/itinerary.service';

type LayerKey = 'eau' | 'signalements' | 'ombre';
type DraftKind = 'eau' | 'banc' | 'abri' | 'ombre';
type View = 'map' | 'search' | 'routes';
type Tone = 'blue' | 'amber' | 'red' | 'dark';
type HourChoice = 'now' | '13' | '15' | 'other';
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
];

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
  private prefs = inject(PrefsService);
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

  private map!: L.Map;
  private layers: Record<LayerKey, L.LayerGroup> = {
    eau: L.layerGroup(),
    signalements: L.layerGroup(),
    ombre: L.layerGroup(),
  };
  private routeLayer = L.layerGroup();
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
  readonly nowHour = new Date().getHours();
  mapWeather = computed(() => this.weather.at(this.nowHour, 'normal'));
  mapWeatherText = computed(() => {
    const w = this.mapWeather();
    return w.live ? `${w.temp} °C · UV ${w.uv} · ${this.weather.label(w)}` : 'Météo indisponible';
  });

  // ---------- Recherche de destination (écran 3) ----------
  query = signal('');
  results = signal<SearchResult[]>([]);
  searching = signal(false);
  searched = signal(false);
  recents = signal<Dest[]>(this.loadRecents());
  nearby = signal<{ name: string; lat: number; lng: number; icon: IconName; dist: number; tone: Tone }[]>([]);
  hourChoice = signal<HourChoice>('now');
  otherHours = Array.from({ length: 16 }, (_, i) => i + 6);

  // ---------- Comparateur d'itinéraires (écran 4) ----------
  hour = signal(this.nowHour);
  rangeMin = signal(13);
  rangeMax = signal(17);
  rangeMid = computed(() => Math.round((this.rangeMin() + this.rangeMax()) / 2));
  mode = signal<Mode>('normal');
  dest = signal<Dest | null>(null);
  originName = signal('Ma position');
  plan = signal<Plan | null>(null);
  selected = signal<'short' | 'best'>('best');
  loadingRoute = signal(false);
  routeNote = signal('');
  estimated = signal(false);
  private cands: Candidate[] = [];
  private userPicked = false;
  private origin: LL | null = null;

  wx = computed(() => this.weather.at(this.hour(), this.mode()));
  wxChip = computed(() => {
    const w = this.wx();
    if (!w.live && !w.sim) return 'Météo n/d';
    return this.mode() === 'pluie' ? `${w.temp} °C · Pluie ${w.rain} %` : `${w.temp} °C · UV ${w.uv}`;
  });
  isRain = computed(() => this.mode() === 'pluie');
  headScore = computed(() => {
    const p = this.plan();
    if (!p || this.isRain()) return '';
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
  }

  ngOnInit() {
    this.initMap();
    void this.weather.load();
    this.subs.add(this.points$.subscribe({
      next: (p) => { this.lastPoints = p; this.renderPoints(p); this.updateExamples(); this.refreshNearby(); },
      error: (e) => console.error(e),
    }));
    this.subs.add(this.zones$.subscribe({
      next: (z) => { this.lastZones = z; this.renderZones(z); this.updateExamples(); },
      error: (e) => console.error(e),
    }));
    this.subs.add(this.signalements$.subscribe({
      next: (all) => {
        // Un signalement infirmé par 3 personnes est retiré de la carte et des calculs d'itinéraire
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
    clearTimeout(this.searchTimer);
    clearTimeout(this.toastTimer);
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

    this.map = L.map(el, { zoomControl: false })
      .setView(L.latLng(center.lat, center.lng), defaultZoom);

    // Fond clair (données OpenStreetMap, style CARTO Positron) : proche du fond gris du prototype
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap',
    }).addTo(this.map);

    // Contour de la zone pilote
    L.circle(L.latLng(center.lat, center.lng), {
      radius: radiusMeters, color: '#1F2937', weight: 1, dashArray: '6 6', fill: false, interactive: false,
    }).addTo(this.map);

    this.map.on('click', (e: L.LeafletMouseEvent) => this.onMapClick(e));
    Object.values(this.layers).forEach((l) => l.addTo(this.map));
    this.routeLayer.addTo(this.map);
    this.applyLayers();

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
      const want = this.show()[k] && this.view() !== 'routes';
      const has = this.map.hasLayer(this.layers[k]);
      if (want && !has) this.layers[k].addTo(this.map);
      if (!want && has) this.map.removeLayer(this.layers[k]);
    });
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
  private popup(title: string, lines: string[], del?: { col: string; id?: string }): HTMLElement {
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
    for (const z of zones) {
      if (typeof z.lat !== 'number' || typeof z.lng !== 'number') continue;
      const color = scoreColor(z.score);
      const lines = [`Score d’ombre : ${z.score}/100 (estimation)`];
      if (z.exemple) lines.push('Donnée d’exemple, à remplacer');
      L.circle([z.lat, z.lng], {
        radius: z.rayon, color, weight: 1, fillColor: color, fillOpacity: 0.25,
      })
        .bindPopup(this.popup(z.nom, lines, { col: COLLECTIONS.zonesOmbre, id: z.id }))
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

  private onMapClick(e: L.LeafletMouseEvent) {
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
  }

  setKind(kind: DraftKind) {
    this.draft.update((d) => ({ ...d, kind }));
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
          : 'Enregistrement impossible : ' + (code || 'erreur inconnue'),
      );
    } finally {
      this.saving.set(false);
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
    this.view.set('search');
    this.refreshNearby();
    setTimeout(() => this.searchInput?.nativeElement.focus(), 150);
  }

  closeSearch() {
    this.view.set('map');
    this.query.set('');
    this.results.set([]);
    this.searched.set(false);
  }

  onQuery(value: string) {
    this.query.set(value);
    clearTimeout(this.searchTimer);
    if (value.trim().length < 3) {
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
    this.hourChoice.set(choice);
    if (choice === 'now') this.setHourRange(this.nowHour);
    else if (choice === '13') this.setHourRange(13);
    else if (choice === '15') this.setHourRange(15);
  }

  onOtherHour(ev: Event) {
    this.setHourRange(Number((ev.target as HTMLSelectElement).value));
  }

  private setHourRange(h: number) {
    this.hour.set(h);
    // Le curseur garde 13 h-17 h comme dans le prototype et s'élargit si l'heure choisie est en dehors
    this.rangeMin.set(Math.min(13, h));
    this.rangeMax.set(Math.max(17, h));
  }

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
    this.mode.set('normal');
    this.syncMapMode();
    this.view.set('routes');
    this.applyLayers();
    this.loadingRoute.set(true);
    this.cancel();

    this.origin = await this.getOrigin();
    const res = await this.routing.fetchCandidates(this.origin, dest, this.lastZones);
    this.cands = res.cands;
    this.estimated.set(res.estimated);
    this.routeNote.set(res.error ?? '');
    this.loadingRoute.set(false);
    this.recompute();
  }

  private async getOrigin(): Promise<LL> {
    if (this.meLL) { this.originName.set('Ma position'); return { lat: this.meLL.lat, lng: this.meLL.lng }; }
    try {
      const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 5000 });
      const ll = L.latLng(pos.coords.latitude, pos.coords.longitude);
      this.setMe(ll, false);
      this.originName.set('Ma position');
      return { lat: ll.lat, lng: ll.lng };
    } catch {
      this.originName.set('Centre de la zone pilote');
      const c = WALKWISE.pilotZone.center;
      return { lat: c.lat, lng: c.lng };
    }
  }

  private currentFloods(): Signalement[] {
    return this.lastSignalements.filter((s) => s.type === 'inondation');
  }

  setMode(m: Mode) {
    this.mode.set(m);
    this.userPicked = false;
    this.syncMapMode();
    this.recompute();
  }

  private syncMapMode() {
    const el = this.mapEl.nativeElement;
    el.classList.toggle('mode-pluie', this.mode() === 'pluie');
    el.classList.toggle('mode-canicule', this.mode() === 'canicule');
  }

  onHour(ev: Event) {
    this.hour.set(Number((ev as CustomEvent).detail?.value ?? this.hour()));
    this.recompute();
  }

  pick(which: 'short' | 'best') {
    this.userPicked = true;
    this.selected.set(which);
    this.draw();
  }

  private recompute() {
    if (!this.cands.length) return;
    const plan = this.routing.choose(this.cands, {
      zones: this.lastZones,
      points: this.lastPoints,
      floods: this.currentFloods(),
      hour: this.hour(),
      mode: this.mode(),
    });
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
        if (e.flooded > 0) { color = '#EF4444'; dash = '10 8'; tag = ' · inondé'; tone = 'bad'; }
        else { color = '#16A34A'; tag = ' · à sec'; tone = 'good'; }
      } else if (key === 'best' || plan.same) {
        color = '#16A34A';
        tag = e.shade >= 0.5 ? ' · ombre' : '';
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

    this.map.fitBounds(bounds, { paddingTopLeft: [30, 210], paddingBottomRight: [30, 380], maxZoom: 18 });
  }

  backFromRoutes() {
    this.routeLayer.clearLayers();
    this.mode.set('normal');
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
    return Math.round(e.shade * 100);
  }

  startNavigation() {
    this.showToast('La navigation guidée arrive à la prochaine étape.');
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
