import { Injectable, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { ALERTE_IDS, AlertePluie, PrevisionsJour, planifierAlertes } from './alertes-pluie';
import { WALKWISE } from './walkwise.config';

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
  /** Alertes actuellement programmées (affichées dans le Profil). */
  readonly programmees = signal<AlertePluie[]>([]);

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

  /** Prévisions quotidiennes sur 7 jours au centre de la zone pilote (Open-Meteo, gratuit, sans clé). */
  async previsions(): Promise<PrevisionsJour> {
    const { lat, lng } = WALKWISE.pilotZone.center;
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
      '&daily=precipitation_probability_max,precipitation_sum&timezone=Africa%2FTunis&forecast_days=7';
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Open-Meteo ${res.status}`);
    const j = (await res.json()) as { daily?: PrevisionsJour };
    if (!j.daily?.time) throw new Error('Prévisions illisibles');
    return j.daily;
  }

  /** Efface les alertes de pluie déjà programmées (les autres notifications ne sont pas touchées). */
  async annuler(): Promise<void> {
    this.programmees.set([]);
    if (!this.disponible()) return;
    try {
      await LocalNotifications.cancel({ notifications: ALERTE_IDS.map((id) => ({ id })) });
    } catch (e) {
      console.error(e);
    }
  }

  /**
   * Reprogramme les alertes à partir des dernières prévisions. Sans autorisation, ne fait rien
   * (la demande d'autorisation se fait depuis le Profil, au moment où l'utilisateur active l'option).
   */
  async programmer(maintenant = new Date()): Promise<AlertePluie[]> {
    if ((await this.verifier()) !== 'accordee') return [];
    const alertes = planifierAlertes(await this.previsions(), maintenant);
    await this.annuler();
    if (alertes.length) {
      await LocalNotifications.schedule({
        notifications: alertes.map((a) => ({
          id: a.id,
          title: a.titre,
          body: a.texte,
          schedule: { at: a.at, allowWhileIdle: true },
          extra: { ww: 'pluie', jour: a.jour },
        })),
      });
    }
    this.programmees.set(alertes);
    return alertes;
  }
}
