import { Component, ElementRef, OnDestroy, OnInit, ViewChild, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  IonChip, IonContent, IonFab, IonFabButton, IonIcon, IonItem, IonLabel, IonList, IonSearchbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { add, locate } from 'ionicons/icons';
import * as L from 'leaflet';
import { Observable, Subscription } from 'rxjs';
import { Firestore, Timestamp, collection, collectionData, query, where } from '@angular/fire/firestore';
import { Geolocation } from '@capacitor/geolocation';
import { WALKWISE } from '../../core/walkwise.config';
import { COLLECTIONS, PointEauRepos, ReportType, Signalement, ZoneOmbre } from '../../core/models';

type LayerKey = 'eau' | 'signalements' | 'ombre';
interface SearchResult { id: number; name: string; lat: number; lng: number; }

const POINT_INFO = {
  eau: { emoji: '💧', label: "Point d'eau", css: 'eau' },
  banc: { emoji: '🪑', label: 'Banc', css: 'repos' },
  abri: { emoji: '⛱️', label: 'Abri', css: 'repos' },
} as const;

const REPORT_INFO: Record<ReportType, { emoji: string; label: string }> = {
  ombre: { emoji: '☀️', label: "Manque d'ombre" },
  boue: { emoji: '🟤', label: 'Boue' },
  inondation: { emoji: '🌊', label: 'Inondation' },
  trottoir: { emoji: '🚧', label: 'Trottoir bloqué' },
};

@Component({
  selector: 'app-carte',
  templateUrl: 'carte.page.html',
  styleUrls: ['carte.page.scss'],
  imports: [IonChip, IonContent, IonFab, IonFabButton, IonIcon, IonItem, IonLabel, IonList, IonSearchbar],
})
export class CartePage implements OnInit, OnDestroy {
  @ViewChild('mapEl', { static: true }) mapEl!: ElementRef<HTMLDivElement>;

  private firestore = inject(Firestore);
  private router = inject(Router);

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

  private map!: L.Map;
  private layers: Record<LayerKey, L.LayerGroup> = {
    eau: L.layerGroup(),
    signalements: L.layerGroup(),
    ombre: L.layerGroup(),
  };
  private subs = new Subscription();
  private meMarker?: L.Marker;
  private destMarker?: L.Marker;

  show = signal<Record<LayerKey, boolean>>({ eau: true, signalements: true, ombre: true });
  results = signal<SearchResult[]>([]);
  searching = signal(false);
  searched = signal(false);
  locError = signal('');
  query = '';

  constructor() {
    addIcons({ add, locate });
  }

  ngOnInit() {
    this.initMap();
    this.subs.add(this.points$.subscribe({ next: (p) => this.renderPoints(p), error: (e) => console.error(e) }));
    this.subs.add(this.zones$.subscribe({ next: (z) => this.renderZones(z), error: (e) => console.error(e) }));
    this.subs.add(this.signalements$.subscribe({ next: (s) => this.renderSignalements(s), error: (e) => console.error(e) }));
  }

  ionViewDidEnter() {
    // La carte est créée avant que l'onglet soit visible : recalculer sa taille
    setTimeout(() => this.map?.invalidateSize(), 0);
  }

  ngOnDestroy() {
    this.subs.unsubscribe();
    this.map?.remove();
  }

  // ---------- Carte ----------
  private initMap() {
    const { center, defaultZoom, radiusMeters } = WALKWISE.pilotZone;
    // fix-map : forcer la taille du conteneur avant que Leaflet ne lise son style
    const el = this.mapEl.nativeElement;
    el.style.position = 'absolute';
    el.style.inset = '0';
    this.map = L.map(this.mapEl.nativeElement, { zoomControl: false })
      .setView(L.latLng(center.lat, center.lng), defaultZoom);

    L.control.zoom({ position: 'bottomleft' }).addTo(this.map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap',
    }).addTo(this.map);

    // Contour de la zone pilote
    L.circle(L.latLng(center.lat, center.lng), {
      radius: radiusMeters, color: '#1F2937', weight: 1, dashArray: '6 6', fill: false, interactive: false,
    }).addTo(this.map);

    Object.values(this.layers).forEach((l) => l.addTo(this.map));

    // Recalcule la taille de la carte quand son conteneur change de taille
    new ResizeObserver(() => this.map?.invalidateSize()).observe(el);
  }

  toggle(key: LayerKey) {
    const visible = !this.show()[key];
    this.show.update((s) => ({ ...s, [key]: visible }));
    if (visible) this.layers[key].addTo(this.map);
    else this.map.removeLayer(this.layers[key]);
  }

  private pin(emoji: string, css: string) {
    return L.divIcon({
      className: '',
      html: `<div class="pin ${css}">${emoji}</div>`,
      iconSize: [34, 34],
      iconAnchor: [17, 17],
      popupAnchor: [0, -14],
    });
  }

  /** Popup construit avec textContent (jamais innerHTML) : les notes des signalements viennent des utilisateurs. */
  private popup(title: string, lines: string[]): HTMLElement {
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
    return root;
  }

  private renderPoints(points: PointEauRepos[]) {
    this.layers.eau.clearLayers();
    for (const p of points) {
      const info = POINT_INFO[p.type];
      if (!info || typeof p.lat !== 'number' || typeof p.lng !== 'number') continue;
      const lines: string[] = [info.label];
      if (p.exemple) lines.push('Donnée d’exemple, à remplacer');
      L.marker([p.lat, p.lng], { icon: this.pin(info.emoji, info.css) })
        .bindPopup(this.popup(p.nom, lines))
        .addTo(this.layers.eau);
    }
  }

  private renderZones(zones: ZoneOmbre[]) {
    this.layers.ombre.clearLayers();
    for (const z of zones) {
      if (typeof z.lat !== 'number' || typeof z.lng !== 'number') continue;
      const color = z.score >= 70 ? '#10B981' : z.score >= 40 ? '#F59E0B' : '#EF4444';
      const lines = [`Score d’ombre : ${z.score}/100 (estimation)`];
      if (z.exemple) lines.push('Donnée d’exemple, à remplacer');
      L.circle([z.lat, z.lng], {
        radius: z.rayon, color, weight: 1, fillColor: color, fillOpacity: 0.25,
      })
        .bindPopup(this.popup(z.nom, lines))
        .addTo(this.layers.ombre);
    }
  }

  private renderSignalements(items: Signalement[]) {
    this.layers.signalements.clearLayers();
    for (const s of items) {
      const info = REPORT_INFO[s.type];
      if (!info || typeof s.lat !== 'number' || typeof s.lng !== 'number') continue;
      const lines: string[] = [];
      if (s.note) lines.push(s.note);
      if (s.expiresAt) lines.push(`Valable jusqu’au ${s.expiresAt.toDate().toLocaleString('fr-FR')}`);
      L.marker([s.lat, s.lng], { icon: this.pin(info.emoji, 'sig') })
        .bindPopup(this.popup(info.label, lines))
        .addTo(this.layers.signalements);
    }
  }

  // ---------- Recherche de destination (Nominatim / OpenStreetMap) ----------
  onInput(ev: Event) {
    this.query = ((ev as CustomEvent).detail?.value ?? '') as string;
    if (!this.query) {
      this.results.set([]);
      this.searched.set(false);
    }
  }

  async search() {
    const q = this.query.trim();
    if (q.length < 3) return;
    this.searching.set(true);
    this.searched.set(false);
    this.results.set([]);

    // Recherche limitée à ~4 km autour de la zone pilote
    const { lat, lng } = WALKWISE.pilotZone.center;
    const d = 0.04;
    const url =
      'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=tn&accept-language=fr&bounded=1' +
      `&viewbox=${lng - d},${lat + d},${lng + d},${lat - d}&q=${encodeURIComponent(q)}`;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as Array<{ place_id: number; display_name: string; lat: string; lon: string }>;
      this.results.set(
        data.map((r) => ({ id: r.place_id, name: r.display_name, lat: Number(r.lat), lng: Number(r.lon) })),
      );
    } catch (e) {
      console.error('Recherche impossible', e);
    } finally {
      this.searching.set(false);
      this.searched.set(true);
    }
  }

  goTo(r: SearchResult) {
    this.results.set([]);
    this.searched.set(false);
    this.destMarker?.remove();
    this.destMarker = L.marker([r.lat, r.lng], { icon: this.pin('📍', 'dest') })
      .bindPopup(this.popup('Destination', [r.name]))
      .addTo(this.map);
    this.map.flyTo([r.lat, r.lng], 17);
    this.destMarker.openPopup();
  }

  // ---------- Position ----------
  async locate() {
    this.locError.set('');
    try {
      const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 10000 });
      const ll = L.latLng(pos.coords.latitude, pos.coords.longitude);
      this.meMarker?.remove();
      this.meMarker = L.marker(ll, { icon: this.pin('', 'me'), interactive: false }).addTo(this.map);
      this.map.flyTo(ll, 17);
    } catch (e) {
      console.error(e);
      this.locError.set('Position indisponible : autorise la localisation.');
      setTimeout(() => this.locError.set(''), 4000);
    }
  }

  goReport() {
    this.router.navigateByUrl('/tabs/signaler');
  }
}
