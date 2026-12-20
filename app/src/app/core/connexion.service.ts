import { Injectable, signal } from '@angular/core';

/**
 * État de la connexion Internet de l'appareil (événements online / offline du navigateur ou de la WebView).
 * « En ligne » signifie qu'un réseau est disponible ; un serveur peut quand même ne pas répondre,
 * chaque fonction garde donc sa propre gestion d'erreur.
 */
@Injectable({ providedIn: 'root' })
export class ConnexionService {
  readonly enLigne = signal(typeof navigator === 'undefined' ? true : navigator.onLine !== false);
  /** Vient de revenir en ligne : bref message « De nouveau en ligne ». */
  readonly retour = signal(false);
  private retourTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    if (typeof window === 'undefined') return;
    window.addEventListener('offline', () => {
      clearTimeout(this.retourTimer);
      this.retour.set(false);
      this.enLigne.set(false);
    });
    window.addEventListener('online', () => {
      this.enLigne.set(true);
      this.retour.set(true);
      clearTimeout(this.retourTimer);
      this.retourTimer = setTimeout(() => this.retour.set(false), 3000);
    });
  }
}
