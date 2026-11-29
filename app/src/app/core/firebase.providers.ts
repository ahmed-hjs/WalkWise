import { isDevMode } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { initializeApp, provideFirebaseApp } from '@angular/fire/app';
import { connectAuthEmulator, getAuth, provideAuth } from '@angular/fire/auth';
import { connectFirestoreEmulator, getFirestore, provideFirestore } from '@angular/fire/firestore';
import { WALKWISE } from './walkwise.config';

/** À ajouter dans les providers de main.ts : ...provideWalkwiseFirebase() */
export function provideWalkwiseFirebase() {
  const useEmu = WALKWISE.useEmulators && isDevMode();
  const host = Capacitor.isNativePlatform() ? WALKWISE.nativeEmulatorHost : WALKWISE.emulatorHost;

  return [
    provideFirebaseApp(() => initializeApp(WALKWISE.firebase)),
    provideAuth(() => {
      const auth = getAuth();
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
