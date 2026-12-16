import { EnvironmentInjector, Injectable, computed, inject, runInInjectionContext, signal } from '@angular/core';
import {
  Auth, GoogleAuthProvider, User, createUserWithEmailAndPassword, onAuthStateChanged,
  sendEmailVerification, signInWithCredential, signInWithEmailAndPassword, signInWithPopup, signOut,
} from '@angular/fire/auth';
import { Firestore, doc, getDoc } from '@angular/fire/firestore';
import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import { ADMIN_EMAILS } from './admin.config';
import { COLLECTIONS } from './models';

export interface Me {
  uid: string;
  email: string | null;
  displayName: string | null;
  emailVerified: boolean;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private auth = inject(Auth);
  private firestore = inject(Firestore);
  private injector = inject(EnvironmentInjector);

  readonly ready = signal(false);
  readonly me = signal<Me | null>(null);
  private adminDoc = signal(false);

  /** Admin = email de la liste ET vérifié, ou document admins/{uid} (voir firestore.rules). */
  readonly isAdmin = computed(() => {
    const m = this.me();
    if (!m) return false;
    const byEmail = m.emailVerified && !!m.email && ADMIN_EMAILS.includes(m.email.toLowerCase());
    return byEmail || this.adminDoc();
  });

  constructor() {
    onAuthStateChanged(this.auth, (u) => {
      this.me.set(u ? this.toMe(u) : null);
      this.adminDoc.set(false);
      if (u) void this.checkAdminDoc(u.uid);
      this.ready.set(true);
    });
  }

  private toMe(u: User): Me {
    return { uid: u.uid, email: u.email, displayName: u.displayName, emailVerified: u.emailVerified };
  }

  private run<T>(fn: () => T): T {
    return runInInjectionContext(this.injector, fn);
  }

  private async checkAdminDoc(uid: string) {
    try {
      const snap = await this.run(() => getDoc(doc(this.firestore, COLLECTIONS.admins, uid)));
      if (this.me()?.uid === uid) this.adminDoc.set(snap.exists());
    } catch {
      /* pas de document admin : normal */
    }
  }

  async signUp(email: string, password: string) {
    const cred = await this.run(() => createUserWithEmailAndPassword(this.auth, email, password));
    await this.run(() => sendEmailVerification(cred.user));
  }

  async signIn(email: string, password: string) {
    await this.run(() => signInWithEmailAndPassword(this.auth, email, password));
  }

  async signInGoogle() {
    if (Capacitor.isNativePlatform() && !Capacitor.isPluginAvailable('FirebaseAuthentication')) {
      // iOS sans GoogleService-Info.plist : le plugin natif est exclu (voir capacitor.config.ts)
      throw { code: 'ww/google-unavailable' };
    }
    if (Capacitor.isNativePlatform()) {
      // Android : le popup web ne marche pas dans le WebView. On passe par le plugin natif,
      // puis on connecte le SDK Firebase JS avec le jeton Google obtenu.
      const res = await FirebaseAuthentication.signInWithGoogle();
      const idToken = res.credential?.idToken;
      if (!idToken) throw { code: 'auth/cancelled-popup-request' };
      const credential = GoogleAuthProvider.credential(idToken);
      await this.run(() => signInWithCredential(this.auth, credential));
      return;
    }
    await this.run(() => signInWithPopup(this.auth, new GoogleAuthProvider()));
  }

  async resendVerification() {
    const u = this.auth.currentUser;
    if (u) await this.run(() => sendEmailVerification(u));
  }

  /** Jeton d'identité Firebase, envoyé au serveur de vérification des signalements. */
  async idToken(): Promise<string | null> {
    const u = this.auth.currentUser;
    return u ? u.getIdToken() : null;
  }

  /** Après avoir cliqué sur le lien de vérification : recharge l'utilisateur et son jeton. */
  async refresh() {
    const u = this.auth.currentUser;
    if (!u) return;
    await u.reload();
    await u.getIdToken(true);
    this.me.set(this.toMe(u));
  }

  logout() {
    return this.run(() => signOut(this.auth));
  }

  errorText(e: unknown): string {
    const code = (e as { code?: string })?.code ?? '';
    switch (code) {
      case 'auth/invalid-email': return 'Adresse email invalide.';
      case 'auth/missing-password': return 'Saisis un mot de passe.';
      case 'auth/weak-password': return 'Mot de passe trop court (6 caractères minimum).';
      case 'auth/email-already-in-use': return 'Cette adresse a déjà un compte : connecte-toi.';
      case 'auth/invalid-credential':
      case 'auth/wrong-password':
      case 'auth/user-not-found': return 'Email ou mot de passe incorrect.';
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request': return 'Connexion annulée.';
      case 'auth/network-request-failed': return 'Réseau indisponible (les émulateurs tournent-ils ?).';
      case 'auth/too-many-requests': return 'Trop de tentatives, réessaie plus tard.';
      case 'ww/google-unavailable': return 'Connexion Google pas encore disponible sur iPhone : utilise l’email et le mot de passe.';
      default: return 'Une erreur est survenue (' + (code || 'inconnue') + ').';
    }
  }
}
