import { Component, inject, signal } from '@angular/core';
import {
  IonButton, IonContent, IonHeader, IonInput, IonSegment, IonSegmentButton, IonLabel, IonTitle, IonToolbar,
} from '@ionic/angular';
import { AuthService } from '../../core/auth.service';

@Component({
  selector: 'app-profil',
  imports: [IonButton, IonContent, IonHeader, IonInput, IonSegment, IonSegmentButton, IonLabel, IonTitle, IonToolbar],
  styles: [`
    .card { background: #fff; color: #1F2937; border-radius: 16px; padding: 16px; margin-bottom: 16px; box-shadow: 0 2px 8px rgba(0,0,0,.15); }
    .card h2 { margin: 0 0 4px; font-size: 20px; }
    .card p { margin: 4px 0; }
    .badge { display: inline-block; background: #F59E0B; color: #fff; border-radius: 12px; padding: 4px 10px; font-size: 13px; font-weight: 600; }
    .msg { font-size: 14px; margin: 8px 0; }
    .err { color: #DC2626; }
    .info { color: #2563EB; }
    ion-input { margin-bottom: 12px; }
    .sep { text-align: center; margin: 12px 0; opacity: .7; }
  `],
  template: `
    <ion-header>
      <ion-toolbar><ion-title>Profil</ion-title></ion-toolbar>
    </ion-header>

    <ion-content class="ion-padding">
      @if (!auth.ready()) {
        <p>Chargement…</p>
      } @else if (auth.me(); as me) {
        <div class="card">
          <h2>{{ me.displayName || me.email }}</h2>
          <p>{{ me.email }}</p>
          @if (auth.isAdmin()) {
            <p><span class="badge">🛠 Administrateur</span></p>
            <p class="msg">Sur la carte, utilise le bouton « Ajouter » pour créer des points d’eau, de repos et des zones d’ombre.</p>
          }
        </div>

        @if (!me.emailVerified) {
          <div class="card">
            <p class="msg">Ton adresse email n’est pas vérifiée. Certaines fonctions (comme le mode administrateur) en ont besoin.</p>
            <p class="msg">En développement (émulateur), le lien de vérification s’affiche dans le terminal où tourne <b>docker compose</b> (cherche « To verify the email address »).</p>
            <ion-button expand="block" (click)="refresh()" [disabled]="busy()">J’ai vérifié mon email</ion-button>
            <ion-button expand="block" fill="outline" (click)="resend()" [disabled]="busy()">Renvoyer l’email de vérification</ion-button>
          </div>
        }

        @if (info()) { <p class="msg info">{{ info() }}</p> }
        @if (error()) { <p class="msg err">{{ error() }}</p> }

        <ion-button expand="block" color="medium" fill="outline" (click)="logout()">Se déconnecter</ion-button>
      } @else {
        <ion-segment [value]="mode()" (ionChange)="setMode($event)">
          <ion-segment-button value="login"><ion-label>Connexion</ion-label></ion-segment-button>
          <ion-segment-button value="signup"><ion-label>Inscription</ion-label></ion-segment-button>
        </ion-segment>

        <div style="height:16px"></div>

        <ion-input label="Email" labelPlacement="floating" fill="outline" type="email" autocomplete="email"
          [value]="email()" (ionInput)="onEmail($event)"></ion-input>
        <ion-input label="Mot de passe" labelPlacement="floating" fill="outline" type="password"
          autocomplete="current-password" [value]="password()" (ionInput)="onPassword($event)"></ion-input>

        @if (error()) { <p class="msg err">{{ error() }}</p> }
        @if (info()) { <p class="msg info">{{ info() }}</p> }

        <ion-button expand="block" (click)="submit()" [disabled]="busy()">
          {{ mode() === 'login' ? 'Se connecter' : 'Créer mon compte' }}
        </ion-button>

        <div class="sep">ou</div>

        <ion-button expand="block" fill="outline" (click)="google()" [disabled]="busy()">Continuer avec Google</ion-button>
      }
    </ion-content>
  `,
})
export class ProfilPage {
  readonly auth = inject(AuthService);

  mode = signal<'login' | 'signup'>('login');
  email = signal('');
  password = signal('');
  busy = signal(false);
  error = signal('');
  info = signal('');

  setMode(ev: Event) {
    const v = (ev as CustomEvent).detail?.value;
    if (v === 'login' || v === 'signup') this.mode.set(v);
    this.error.set('');
    this.info.set('');
  }

  onEmail(ev: Event) { this.email.set(String((ev as CustomEvent).detail?.value ?? '')); }
  onPassword(ev: Event) { this.password.set(String((ev as CustomEvent).detail?.value ?? '')); }

  private async run(action: () => Promise<void>, okInfo = '') {
    this.busy.set(true);
    this.error.set('');
    this.info.set('');
    try {
      await action();
      if (okInfo) this.info.set(okInfo);
    } catch (e) {
      console.error(e);
      this.error.set(this.auth.errorText(e));
    } finally {
      this.busy.set(false);
    }
  }

  submit() {
    const email = this.email().trim();
    const password = this.password();
    if (!email || !password) {
      this.error.set('Saisis ton email et ton mot de passe.');
      return;
    }
    if (this.mode() === 'login') {
      return this.run(() => this.auth.signIn(email, password));
    }
    return this.run(
      () => this.auth.signUp(email, password),
      'Compte créé. Un email de vérification a été envoyé.',
    );
  }

  google() { return this.run(() => this.auth.signInGoogle()); }

  async refresh() {
    await this.run(() => this.auth.refresh());
    if (!this.error() && !this.auth.me()?.emailVerified) {
      this.error.set('Email pas encore vérifié : ouvre d’abord le lien reçu.');
    }
  }

  resend() { return this.run(() => this.auth.resendVerification(), 'Email de vérification renvoyé.'); }

  async logout() {
    await this.auth.logout();
    this.password.set('');
    this.info.set('');
    this.error.set('');
  }
}
