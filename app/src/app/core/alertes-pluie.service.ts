import { Injectable, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

/** État de l'autorisation des notifications sur l'appareil. */
export type EtatNotifs = 'indisponible' | 'a-demander' | 'accordee' | 'refusee';

/**
 * Alertes de pluie : notification locale la veille au soir quand de la pluie est prévue.
 * Notifications locales = programmées par l'app sur le téléphone, sans serveur ni compte
 * (fonctionne aussi hors ligne une fois programmées). Indisponible dans la version web.
 */
@Injectable({ providedIn: 'root' })
export class AlertesPluieService {
  readonly etat = signal<EtatNotifs>(Capacitor.isNativePlatform() ? 'a-demander' : 'indisponible');

  disponible(): boolean {
    return Capacitor.isNativePlatform();
  }

  /** Lit l'autorisation sans rien demander à l'utilisateur. */
  async verifier(): Promise<EtatNotifs> {
    if (!this.disponible()) return 'indisponible';
    try {
      const p = await LocalNotifications.checkPermissions();
      this.etat.set(p.display === 'granted' ? 'accordee' : p.display === 'denied' ? 'refusee' : 'a-demander');
    } catch (e) {
      console.error(e);
      this.etat.set('indisponible');
    }
    return this.etat();
  }

  /** Demande l'autorisation (boîte de dialogue du système, une seule fois : ensuite, réglages du téléphone). */
  async autoriser(): Promise<boolean> {
    if (!this.disponible()) return false;
    if ((await this.verifier()) === 'accordee') return true;
    try {
      const p = await LocalNotifications.requestPermissions();
      this.etat.set(p.display === 'granted' ? 'accordee' : 'refusee');
    } catch (e) {
      console.error(e);
      this.etat.set('refusee');
    }
    return this.etat() === 'accordee';
  }
}
