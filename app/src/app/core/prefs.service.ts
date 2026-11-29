import { Injectable, signal } from '@angular/core';

const KEY = 'ww.prefs';

/** Préférences de confort (écran Profil). Stockées sur l'appareil : jamais envoyées au serveur. */
@Injectable({ providedIn: 'root' })
export class PrefsService {
  readonly shadePriority = signal(true);
  readonly rainAlerts = signal(true);

  constructor() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const p = JSON.parse(raw) as { shadePriority?: boolean; rainAlerts?: boolean };
        if (typeof p.shadePriority === 'boolean') this.shadePriority.set(p.shadePriority);
        if (typeof p.rainAlerts === 'boolean') this.rainAlerts.set(p.rainAlerts);
      }
    } catch { /* stockage indisponible : valeurs par défaut */ }
  }

  setShadePriority(v: boolean) { this.shadePriority.set(v); this.save(); }
  setRainAlerts(v: boolean) { this.rainAlerts.set(v); this.save(); }

  private save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ shadePriority: this.shadePriority(), rainAlerts: this.rainAlerts() }));
    } catch { /* ignoré */ }
  }
}
