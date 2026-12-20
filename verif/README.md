# Serveur de vérification des signalements

Petit serveur (Cloudflare Worker, offre gratuite, **sans carte bancaire**) par lequel passe chaque signalement avant d'être publié. L'app ne peut plus écrire elle-même dans `signalements` (voir `firestore.rules`).

## Ce qu'il vérifie, dans l'ordre

1. **Identité** : jeton Firebase de l'utilisateur connecté.
2. **Limite** : 5 signalements publiés par jour et par utilisateur (heure de Tunis), réglable par `LIMITE_JOUR`.
3. **Métadonnées de la photo** (lues par l'app dans le fichier original, avant réduction) :
   - date de prise de vue **obligatoire** : une capture d'écran ou une image téléchargée n'en a pas ;
   - photo prise il y a **moins de 15 min** (`DELAI_MAX_MIN`) ;
   - prise à **moins de 150 m** du lieu signalé (`DISTANCE_MAX_M`) : GPS de la photo s'il existe, sinon position du téléphone relevée au moment de la photo (sa précision s'ajoute à la tolérance, 100 m au plus).
4. **Contenu, avec Google Gemini** : `conforme`, `non_conforme` ou `incertain`.

| Résultat | Ce qui se passe |
|---|---|
| Conforme | Publié, notification à l'admin |
| Non conforme | Refusé, avec la raison donnée par l'IA |
| Incertain (1re fois) | L'app demande de reprendre la photo |
| Incertain (2e fois en 15 min) | Publié quand même, notification à l'admin |
| IA indisponible (quota, réseau, pas de réponse en 12 s) | Un nouvel essai si la panne est passagère, puis publié « non analysé », notification à l'admin. Réglable : `SI_IA_INDISPONIBLE = "refuser"` dans `wrangler.toml` |

À chaque publication, un document `notifications_admin/{id}` est créé : l'admin le voit sur la carte (« 🔔 N nouveaux ») et peut supprimer le signalement. Sa validation n'est pas nécessaire.

**Limites à annoncer** : la photo en direct et les métadonnées freinent le spam, mais une personne très motivée peut les contourner (application modifiée, métadonnées falsifiées). L'IA juge le contenu de la photo, pas sa date ni son lieu. Les votes de la communauté et l'admin restent la dernière barrière.

**Données** : sur l'offre gratuite de l'API Gemini, Google peut utiliser les contenus envoyés pour améliorer ses produits. L'app l'indique sous le bouton photo ; ne photographiez pas de personnes reconnaissables.

## En local (avec les émulateurs Firebase)

1. Créer une clé Gemini gratuite sur https://aistudio.google.com/apikey.
2. `cp verif/.dev.vars.example verif/.dev.vars`, puis coller la clé dans `verif/.dev.vars` (fichier ignoré par Git).
3. Lancer : `docker compose up firebase verif` (et `dev` pour l'app dans le navigateur). Le serveur répond sur http://localhost:8787 (`GET /` affiche `{"ok":true,…}`).
4. Sur la tablette en USB, ajouter : `adb reverse tcp:8787 tcp:8787`. En Wi-Fi, rien à faire : l'app utilise la même adresse que les émulateurs (`nativeEmulatorHost`), port 8787.

Sans clé Gemini, tout fonctionne quand même : les signalements sont publiés « non analysés ».

Tests : `docker compose run --rm -w /workspace/verif verif sh -c "npm install && npm test"`.

## En ligne (quand le vrai projet Firebase existe)

1. Créer un compte gratuit sur https://dash.cloudflare.com (aucune carte demandée).
2. Console Firebase → Paramètres du projet → Comptes de service → **Générer une nouvelle clé privée** (fichier JSON, à ne jamais committer).
3. Dans `verif/wrangler.toml`, section `[env.production.vars]`, remplacer `PROJECT_ID` par l'ID du projet Firebase.
4. Depuis `verif/` :
   ```bash
   npx wrangler login
   npx wrangler secret put GEMINI_API_KEY --env production
   npx wrangler secret put SERVICE_ACCOUNT_JSON --env production < chemin/vers/cle-service.json
   npx wrangler deploy --env production
   ```
5. Copier l'adresse affichée (`https://walkwise-verif.<compte>.workers.dev`) dans `app/src/app/core/verif.config.ts` (`prodUrl`), puis déployer les règles : `firebase deploy --only firestore:rules`.
