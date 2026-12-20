import { Injectable, Injector, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { ALERTE_IDS, AlertePluie, PrevisionsJour, planifierAlertes } from './alertes-pluie';
import { WALKWISE } from './walkwise.config';
import { PrefsService } from './prefs.service';

/** Reprogrammation au retour dans l'app : pas plus d'une fois toutes les 3 h (prévisions mises à jour). */
const INTERVALLE_MS = 3 * 3_600_000;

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

  private readonly prefs = inject(PrefsService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private derniere = 0;
  private demarre = false;

  /**
   * Appelé une fois au démarrage (AppComponent) :
   *  - un toucher sur une alerte ouvre l'onglet Météo ;
   *  - l'option « Alertes de pluie » du Profil active (autorisation + programmation) ou coupe les alertes ;
   *  - au retour dans l'app, les alertes sont recalculées avec les prévisions du moment.
   */
  demarrer(): void {
    if (this.demarre || !this.disponible()) return;
    this.demarre = true;
    void LocalNotifications.addListener('localNotificationActionPerformed', (a) => {
      if (a.notification?.extra?.ww === 'pluie') void this.router.navigateByUrl('/tabs/meteo');
    });
    effect(() => {
      const actif = this.prefs.rainAlerts();
      untracked(() => void this.appliquer(actif, true));
    }, { injector: this.injector });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - this.derniere > INTERVALLE_MS) {
        void this.appliquer(this.prefs.rainAlerts(), false);
      }
    });
  }

  /** Option activée : demande l'autorisation si besoin (seulement à l'activation) puis programme ; sinon efface. */
  private async appliquer(actif: boolean, peutDemander: boolean) {
    try {
      if (!actif) { await this.annuler(); return; }
      if (peutDemander && (await this.verifier()) === 'a-demander') await this.autoriser();
      await this.programmer();
      this.derniere = Date.now();
    } catch (e) {
      console.error('Alertes de pluie', e); // hors ligne : on réessaiera au prochain retour dans l'app
    }
  }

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

  /**
   * Menu Démo : envoie tout de suite (dans 5 s) une alerte de pluie d'essai, pour la montrer sans attendre
   * qu'il pleuve. Demande l'autorisation si besoin. Renvoie un message à afficher.
   */
  async tester(): Promise<string> {
    if (!this.disponible()) return 'Alerte de pluie : sur téléphone uniquement (app Android ou iPhone).';
    if (!(await this.autoriser())) return 'Notifications refusées : autorise-les pour WalkWise dans les réglages du téléphone.';
    await LocalNotifications.schedule({
      notifications: [{
        id: ALERTE_IDS[ALERTE_IDS.length - 1], // dernier identifiant de la plage : n'écrase pas les vraies alertes proches
        title: '🌧️ Pluie prévue demain (essai)',
        body: '90 % de risque · 6,0 mm. WalkWise vous proposera des trajets qui évitent les zones inondées et boueuses.',
        schedule: { at: new Date(Date.now() + 5000), allowWhileIdle: true },
        extra: { ww: 'pluie', essai: true },
      }],
    });
    return 'Alerte d’essai programmée : elle arrive dans 5 secondes (tu peux verrouiller le téléphone).';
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
