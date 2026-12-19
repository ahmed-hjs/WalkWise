import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'tn.supcom.walkwise',
  appName: 'WalkWise',
  webDir: 'www',
  // Dev : les émulateurs Firebase sont en http://, alors que l'app est servie en https://localhost.
  // À retirer (ou passer à false) pour une version de production.
  server: { androidScheme: 'https', cleartext: true },
  android: { allowMixedContent: true },
  ios: {
    // La connexion Google native exige ios/App/App/GoogleService-Info.plist (vrai projet Firebase) :
    // sans ce fichier, le plugin FirebaseAuthentication ferait planter l'app au démarrage.
    contentInset: 'never',
  },
  plugins: {
    // On garde le SDK Firebase JS pour Firestore : le plugin natif ne sert qu'à obtenir le jeton Google.
    FirebaseAuthentication: { skipNativeAuth: true, providers: ['google.com'] },
  },
};

export default config;
