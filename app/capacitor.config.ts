import type { CapacitorConfig } from '@capacitor/cli';

// Build de développement (émulateurs Firebase et serveur de vérification en http sur l'ordinateur) :
//   WALKWISE_DEV=1 npx cap sync   (ou : npm run cap:dev)
// Sans cette variable (npm run cap:prod), l'app de production n'autorise que le https.
const dev = process.env['WALKWISE_DEV'] === '1';

const config: CapacitorConfig = {
  appId: 'tn.supcom.walkwise',
  appName: 'WalkWise',
  webDir: 'www',
  server: dev ? { androidScheme: 'https', cleartext: true } : { androidScheme: 'https' },
  android: { allowMixedContent: dev },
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
