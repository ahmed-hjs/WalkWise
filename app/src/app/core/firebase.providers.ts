import { isDevMode } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { getApp, initializeApp, provideFirebaseApp } from '@angular/fire/app';
import { connectAuthEmulator, getAuth, initializeAuth, provideAuth } from '@angular/fire/auth';
import { indexedDBLocalPersistence } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, provideFirestore } from '@angular/fire/firestore';
import { devHost } from './dev-host';
import { WALKWISE } from './walkwise.config';

/** À ajouter dans les providers de main.ts : ...provideWalkwiseFirebase() */
export function provideWalkwiseFirebase() {
  const useEmu = WALKWISE.useEmulators && isDevMode();
  const host = devHost();

  return [
    provideFirebaseApp(() => initializeApp(WALKWISE.firebase)),
    provideAuth(() => {
      // Sur téléphone, getAuth() charge aussi l'outil de connexion par popup (une page Google cachée). Sur iOS,
      // l'app est servie en capacitor://localhost : cette page ne se charge jamais et Firebase Auth reste bloqué
      // (onglets Profil et Signalement sur « Chargement… »). initializeAuth sans popup règle le problème ;
      // la connexion Google sur téléphone passe de toute façon par le plugin natif.
      const auth = Capacitor.isNativePlatform()
        ? initializeAuth(getApp(), { persistence: indexedDBLocalPersistence })
        : getAuth();
      if (useEmu) {
        connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
      }
      return auth;
    }),
    provideFirestore(() => {
      const firestore = getFirestore();
      if (useEmu) {
        connectFirestoreEmulator(firestore, host, 8080);
      }
      return firestore;
    }),
  ];
}
