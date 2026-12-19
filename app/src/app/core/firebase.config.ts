// Configuration Firebase selon le build.
//  - Build de développement (ng serve, ng build --configuration development) : émulateurs Docker, projet factice.
//  - Build de production (ng build, configuration par défaut) : le vrai projet Firebase ci-dessous.
// Ces valeurs ne sont pas secrètes : elles identifient le projet, la sécurité vient des règles Firestore.
import { environment } from '../../environments/environment';
import { WALKWISE } from './walkwise.config';

/** Console Firebase > Paramètres du projet > Vos applications > Web (icône </>) > Configuration. */
export const FIREBASE_PROD = {
  apiKey: 'AIzaSyB6Lbpa7iFntYoEH1niJm5LuFDT5pGdBKQ',
  authDomain: 'walkwise-tunisia.firebaseapp.com',
  projectId: 'walkwise-tunisia',
  storageBucket: 'walkwise-tunisia.firebasestorage.app',
  messagingSenderId: '839259413676',
  appId: '1:839259413676:web:5c8a3a333edd1d9de75309',
};

const FIREBASE_DEV = {
  apiKey: 'demo-key',
  authDomain: 'demo-walkwise.firebaseapp.com',
  projectId: 'demo-walkwise',
  appId: 'demo-app-id',
};

/** true = émulateurs Docker (build de développement uniquement). */
export function useEmulators(): boolean {
  return !environment.production && WALKWISE.useEmulators;
}

export function firebaseConfig() {
  if (useEmulators()) return FIREBASE_DEV;
  if (!FIREBASE_PROD.apiKey) {
    console.error('[WalkWise] Build de production sans configuration Firebase : remplir FIREBASE_PROD dans core/firebase.config.ts.');
    return FIREBASE_DEV;
  }
  return FIREBASE_PROD;
}
