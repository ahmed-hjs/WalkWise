// Configuration centrale de WalkWise.

export const WALKWISE = {
  // true = Auth/Firestore pointent vers les émulateurs Docker (uniquement en mode dev).
  useEmulators: true,
  // Hôte des émulateurs vu par le NAVIGATEUR. Sur PC : localhost.
  // Pour tester sur un téléphone : mettre l'IP locale du PC (ex. 192.168.1.20).
  emulatorHost: 'localhost',

  // Valeurs factices : suffisent pour les émulateurs (projet "demo-walkwise").
  // Pour le vrai projet : Console Firebase > Paramètres du projet > Vos applications > Web.
  firebase: {
    apiKey: 'demo-key',
    authDomain: 'demo-walkwise.firebaseapp.com',
    projectId: 'demo-walkwise',
    appId: 'demo-app-id',
  },

  // Zone pilote : Technopôle d'El Ghazala (Ariana).
  // Centre approximatif basé sur les coordonnées de Sup'Com : À VÉRIFIER / AJUSTER sur OpenStreetMap.
  pilotZone: {
    name: "Technopôle d'El Ghazala",
    center: { lat: 36.8908, lng: 10.1833 },
    radiusMeters: 1500,
    defaultZoom: 16,
  },
} as const;
