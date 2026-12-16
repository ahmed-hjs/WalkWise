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
    // Le plugin natif de connexion Google exige GoogleService-Info.plist (vrai projet Firebase) : sans ce
    // fichier, il ferait planter l'app au démarrage. On l'exclut d'iOS tant qu'il n'est pas ajouté ;
    // la connexion par email fonctionne. Quand le fichier est là, retirer cette liste et refaire `npx cap sync ios`.
    includePlugins: ['@capacitor/app', '@capacitor/geolocation', '@capacitor/haptics', '@capacitor/keyboard', '@capacitor/status-bar'],
    contentInset: 'never',
  },
  plugins: {
    // On garde le SDK Firebase JS pour Firestore : le plugin natif ne sert qu'à obtenir le jeton Google.
    FirebaseAuthentication: { skipNativeAuth: true, providers: ['google.com'] },
  },
};

export default config;
