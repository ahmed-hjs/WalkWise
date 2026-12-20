import { Capacitor } from '@capacitor/core';
import { getApp, initializeApp, provideFirebaseApp } from '@angular/fire/app';
import { connectAuthEmulator, getAuth, initializeAuth, provideAuth } from '@angular/fire/auth';
import { indexedDBLocalPersistence } from 'firebase/auth';
import { connectFirestoreEmulator, provideFirestore } from '@angular/fire/firestore';
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore';
import { devHost } from './dev-host';
import { firebaseConfig, useEmulators } from './firebase.config';

/** À ajouter dans les providers de main.ts : ...provideWalkwiseFirebase() */
export function provideWalkwiseFirebase() {
  const useEmu = useEmulators();
  const host = devHost();

  return [
    provideFirebaseApp(() => initializeApp(firebaseConfig())),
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
      // Copie locale persistante (IndexedDB) : hors ligne, la carte garde les derniers points d'eau, zones d'ombre
      // et signalements reçus. Les lectures « depuis le serveur » (stats du Profil) restent explicites.
      const firestore = initializeFirestore(getApp(), {
        localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      });
      if (useEmu) {
        connectFirestoreEmulator(firestore, host, 8080);
      }
      return firestore;
    }),
  ];
}
