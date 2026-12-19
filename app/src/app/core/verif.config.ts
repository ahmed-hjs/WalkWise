// Serveur de vérification des signalements (dossier verif/ : Cloudflare Worker, métadonnées + IA Gemini).
//  - Développement : `docker compose up verif`, joignable sur le même hôte que les émulateurs, port 8787.
//  - Production : l'adresse donnée par `npx wrangler deploy` (ex. https://walkwise-verif.<compte>.workers.dev).
export const VERIF: { prodUrl: string; devPort: number } = {
  prodUrl: 'https://walkwise-verif-production.walkwise-tn.workers.dev',
  devPort: 8787,
};
