import { Component, inject, signal } from '@angular/core';
import { IonContent } from '@ionic/angular';

import { AuthService } from '../../core/auth.service';
import { WwIconComponent } from '../../core/ww-icon.component';

@Component({
  selector: 'app-profil',
  imports: [IonContent, WwIconComponent],
  templateUrl: './profil.page.html',
  styleUrls: ['./profil.page.scss'],
})
export class ProfilPage {
  readonly auth = inject(AuthService);

  mode = signal<'login' | 'signup'>('login');
  email = signal('');
  password = signal('');
  busy = signal(false);
  error = signal('');
  info = signal('');

  showPwd = signal(false);

  setMode(m: 'login' | 'signup') {
    this.mode.set(m);
    this.error.set('');
    this.info.set('');
  }

  initial(s: string | null | undefined): string {
    return (s || '?').trim().charAt(0) || '?';
  }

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
