import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { IonContent } from '@ionic/angular';
import { Firestore, collection, collectionData } from '@angular/fire/firestore';
import { Observable } from 'rxjs';
import { COLLECTIONS, PointEauRepos } from '../../core/models';
import { WALKWISE } from '../../core/walkwise.config';
import { IconName } from '../../core/icons';
import { WwIconComponent } from '../../core/ww-icon.component';
import { WeatherService, Wx } from '../../core/weather.service';
import { haversine } from '../../core/itinerary.service';
import { DemoService } from '../../core/demo.service';

@Component({
  selector: 'app-meteo',
  templateUrl: 'meteo.page.html',
  styleUrls: ['meteo.page.scss'],
  imports: [IonContent, WwIconComponent],
})
export class MeteoPage {
  private firestore = inject(Firestore);
  private router = inject(Router);
  readonly weather = inject(WeatherService);

  /** « à 14 h 10 » aujourd'hui, « hier à 21 h 05 » sinon. */
  depuisTexte(ms: number): string {
    const d = new Date(ms);
    const h = `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`;
    return new Date().toDateString() === d.toDateString() ? `à ${h}` : `hier à ${h}`;
  }

  private points = toSignal(
    collectionData(collection(this.firestore, COLLECTIONS.pointsEauRepos), { idField: 'id' }) as unknown as Observable<
      PointEauRepos[]
    >,
    { initialValue: [] as PointEauRepos[] },
  );

  private readonly demo = inject(DemoService);
  hour = signal(this.demo.maintenant().getHours());
  now = computed(() => this.weather.at(this.hour()));
  slots = computed(() => this.weather.slots(this.hour() + 1));
  alert = computed(() => this.weather.rainAlert(this.hour()));
  rainy = computed(() => this.now().rain >= 50);

  nearby = computed(() => {
    const c = WALKWISE.pilotZone.center;
    return this.points()
      .filter((p) => typeof p.lat === 'number' && typeof p.lng === 'number')
      .map((p) => ({
        p,
        dist: haversine(c, p),
        icon: (p.type === 'eau' ? 'drop' : p.type === 'banc' ? 'bench' : 'umbrella') as IconName,
      }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 4);
  });
  hasExamples = computed(() => this.points().some((p) => p.exemple));

  ionViewWillEnter() {
    this.hour.set(this.demo.maintenant().getHours());
    void this.weather.load();
  }

  uv(w: Wx) { return this.weather.uvLabel(w.uv); }
  sky(w: Wx) { return this.weather.sky(w); }
  slotIcon(w: Wx): IconName { return this.weather.icon(w); }
  icon(w: Wx): IconName { return this.weather.icon(w); }

  fmtDist(m: number): string {
    return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`;
  }

  verified(p: PointEauRepos): string {
    if (!p.verifieLe) return 'non vérifié';
    const days = Math.floor((Date.now() - p.verifieLe.toDate().getTime()) / 86400000);
    if (days <= 0) return "vérifié aujourd'hui";
    if (days === 1) return 'vérifié hier';
    return `vérifié il y a ${days} j`;
  }

  goMap() {
    this.router.navigateByUrl('/tabs/carte');
  }
}
