# WalkWise Tunisia

**Marcher à l'ombre, au sec et en sécurité.** WalkWise est une application mobile qui propose aux piétons l'itinéraire le plus **confortable**, et pas seulement le plus court : à l'ombre quand il fait chaud, en évitant les flaques et les zones inondées quand il pleut, en tenant compte des obstacles signalés par la communauté.

Projet **Mobile Dev Project**, SUP'COM. Zone pilote : **Technopôle d'El Ghazala** (Ariana).
Équipe : Ahmed Haj Said, Nour Allani, Rawand Laouini, Anas Saoudi, Chayma Azzabou.

| | |
|---|---|
| **Essayer l'app en ligne** | https://walkwise-tunisia.web.app (même code que les apps Android et iPhone) |
| **Code source** | https://github.com/ahmed-hjs/WalkWise |
| **APK Android** | https://github.com/ahmed-hjs/WalkWise/releases/latest (fichier `.apk` de la dernière version) |

---

## Sommaire

1. [Fonctionnalités](#1-fonctionnalités)
2. [Architecture](#2-architecture)
3. [Technologies](#3-technologies)
4. [Structure du dépôt](#4-structure-du-dépôt)
5. [Prérequis](#5-prérequis)
6. [Frontend : installation et exécution](#6-frontend--installation-et-exécution)
7. [Backend : installation et exécution](#7-backend--installation-et-exécution)
8. [API](#8-api)
9. [Données](#9-données)
10. [Tests](#10-tests)
11. [Menu Démo (présentation)](#11-menu-démo-présentation)
12. [Configuration et secrets](#12-configuration-et-secrets)
13. [Dépannage](#13-dépannage)
14. [Limites connues et suite du projet](#14-limites-connues-et-suite-du-projet)

---

## 1. Fonctionnalités

| Fonction | Détail |
|---|---|
| **Carte** | Leaflet + OpenStreetMap, centrée sur El Ghazala. Couches : points d'eau, bancs et abris ; signalements ; zones d'ombre ; zones de pluie (flaques, boue), affichées quand il pleut. Passage progressif en mode nuit au coucher du soleil. |
| **Itinéraires** | Deux tracés comparés : **le plus court** et **le plus confortable**, avec durée, part d'ombre et score sur 10. Curseur d'heure de départ (maintenant à +10 h, à la minute) : les ombres portées des bâtiments, les scores et l'éclairage de la carte suivent en direct. |
| **Calcul de l'ombre** | Lancer de rayons à partir de la position du soleil (SunCalc) et de 16 600 bâtiments et arbres (OpenStreetMap + Overture Maps), embarqués dans l'app : calcul instantané, sans réseau. |
| **Pluie et chaleur** | Par temps de pluie (prévision ≥ 60 %), l'itinéraire contourne les zones de flaques et de boue relevées sur le terrain et les inondations signalées. Par forte chaleur (≥ 35 °C), l'ombre et les points d'eau comptent davantage. |
| **Navigation guidée** | Instructions en français (« Dans 120 m, tournez à droite »), temps restant, heure d'arrivée, ombre des 200 prochains mètres, alerte et recalcul en cas d'écart, écran d'arrivée. |
| **Météo** | Open-Meteo heure par heure : température, ressenti, UV, pluie, vent, nuages. Dernière météo gardée hors ligne. |
| **Signalements** | Zone inondée, boue, trottoir bloqué, plein soleil. Photo **prise sur place**, vérifiée par le serveur (date et lieu de la photo, limite de 5 par jour, analyse du contenu par l'IA Gemini) avant publication. Valables 24 h, prolongés par chaque confirmation, retirés après 3 « Infirmer ». |
| **Comptes** | E-mail et mot de passe, ou Google (Android, iPhone, web). Profil : statistiques, « Mes signalements », préférences (priorité à l'ombre, alertes de pluie, allure de marche). |
| **Alertes de pluie** | Notification locale la veille à 18 h pour chaque jour de pluie des 7 prochains jours (app Android et iPhone). |
| **Administration** | Ajouter, modifier et supprimer points d'eau, zones d'ombre et zones de pluie ; liste des nouveaux signalements ; liste des signalements contestés, à garder ou supprimer. |
| **Hors ligne** | Bandeau « Hors ligne », dernières données de la carte et de la météo conservées, recherche, envoi et votes bloqués avec un message clair. |

---

## 2. Architecture

```
   App (Ionic + Angular, empaquetée par Capacitor)          Android · iPhone · navigateur
     │  calcul d'ombre, choix d'itinéraire, navigation : dans l'app (bâtiments embarqués)
     │
     ├── Firebase Authentication ........ comptes (e-mail, Google)
     ├── Cloud Firestore (SDK, temps réel) points d'eau, zones, signalements, votes, notifications admin
     │        └── règles de sécurité = logique métier côté serveur (droits, validation, compteurs de votes)
     ├── Serveur de vérification ........ POST /signalements (Cloudflare Worker, écrit par l'équipe)
     │        └── jeton Firebase → limite par jour → métadonnées de la photo → IA Gemini → écriture Firestore
     └── API externes .................... OpenRouteService (tracés piétons), Open-Meteo (météo),
                                            Nominatim (recherche d'adresse), tuiles OpenStreetMap
```

Le backend est **serverless** :

- **Firebase** fournit l'authentification et la base de données. Les **règles Firestore** (`firestore.rules`) appliquent les règles métier côté serveur : un vote par personne, des compteurs qui ne peuvent changer que d'une unité, l'écriture des données réservée à l'admin, et la publication d'un signalement interdite hors du serveur de vérification.
- **Le serveur de vérification** (`verif/`) est le code serveur écrit par l'équipe. Il est le seul à pouvoir publier un signalement.

**Communication frontend - backend :**

| Canal | Utilisé pour | Sécurité |
|---|---|---|
| SDK Firebase (WebSocket / gRPC-web) | Lecture en temps réel (carte, votes, notifications), votes, données admin | Jeton d'identité Firebase + règles Firestore |
| HTTPS `POST /signalements` (JSON) | Envoi d'un signalement avec sa photo | En-tête `Authorization: Bearer <jeton Firebase>`, vérifié par le serveur |
| HTTPS (REST) vers les API externes | Itinéraires, météo, recherche | Clé OpenRouteService ; Open-Meteo et Nominatim sans clé |

---

## 3. Technologies

| Besoin | Outil |
|---|---|
| Frontend | **Ionic 9 + Angular 22** (composants standalone, signaux), **Capacitor 8** pour Android et iOS |
| Carte | Leaflet 1.9 + tuiles OpenStreetMap |
| Position du soleil | SunCalc (calcul local) |
| Bâtiments et arbres | OpenStreetMap + Overture Maps, extraits par `scripts/extraire-batiments.mjs` |
| Base de données et comptes | Firebase : Authentication + Cloud Firestore |
| Serveur de vérification | Cloudflare Workers (JavaScript), Google Gemini (analyse des photos) |
| Itinéraires piétons | OpenRouteService (profil foot-walking, instructions en français) |
| Météo | Open-Meteo |
| Recherche d'adresse | Nominatim (OpenStreetMap) |
| Notifications | `@capacitor/local-notifications` (alertes de pluie) |
| Tests | Vitest (app), `node:test` (serveur) |
| Outils | Docker (environnement de développement), émulateurs Firebase, GitHub Actions (compilation iPhone), Firebase Hosting (site web) |

Tous ces services sont utilisés dans leur offre **gratuite**, sans carte bancaire.

---

## 4. Structure du dépôt

```
WalkWise/
├── README.md
├── Dockerfile, docker-compose.yml   # environnement de développement (app, émulateurs, serveur)
├── firebase.json, .firebaserc       # émulateurs, hébergement du site, projet de production (alias prod)
├── firestore.rules                  # règles de sécurité de la base
├── firestore.indexes.json
├── data/                            # données de départ (source de vérité, chargées par seed.mjs)
│   ├── points_eau_repos.json        # points d'eau, bancs, abris
│   ├── zones_ombre.json             # zones d'ombre ajoutées à la main
│   └── zones_pluie.json             # zones de flaques et de boue par temps de pluie
├── scripts/
│   ├── seed.mjs                     # charge data/*.json dans l'émulateur ou le vrai projet
│   ├── compte-admin.mjs             # crée un compte administrateur (ex. compte de démonstration du jury)
│   └── extraire-batiments.mjs       # bâtiments et arbres -> app/src/assets/ombre/batiments.json
├── verif/                           # BACKEND : serveur de vérification (Cloudflare Worker)
│   ├── src/index.js
│   ├── test/verif.test.js
│   └── wrangler.toml
├── docs/ios.md                      # installer l'app sur iPhone (Sideloadly)
├── .github/workflows/ios.yml        # compilation de l'app iPhone sur un Mac de GitHub
└── app/                             # FRONTEND : application Ionic + Angular
    ├── android/, ios/               # projets natifs (Capacitor)
    ├── capacitor.config.ts
    └── src/
        ├── assets/ombre/batiments.json
        └── app/
            ├── core/                # services : ombre, itinéraires, navigation, météo, signalements,
            │                        # statistiques, préférences, alertes, démo, configuration Firebase
            ├── pages/               # carte, signaler, meteo, profil
            └── tabs/                # barre d'onglets
```

---

## 5. Prérequis

- **Docker Desktop** récent (commande `docker compose`) et **Git**. Node, Ionic et la Firebase CLI sont dans l'image Docker.
- Pour l'app Android : **Android Studio** (SDK et JDK fournis).
- Pour mettre en ligne (production) : **Node.js 22+** sur l'ordinateur (commandes `npx`), et l'accès au projet Firebase et au compte Cloudflare.
- Ports libres en local : `8100` (app), `4000` (interface des émulateurs), `8080` (Firestore), `9099` (Auth), `8787` (serveur de vérification).

---

## 6. Frontend : installation et exécution

### 6.1 En local (développement, avec les émulateurs)

```bash
git clone https://github.com/ahmed-hjs/WalkWise
cd WalkWise

# Dépendances de l'app (une fois, quelques minutes)
docker compose run --rm -w /workspace/app dev npm install

# App + émulateurs Firebase + serveur de vérification (laisser ce terminal ouvert)
docker compose up firebase verif dev
```

Dans un deuxième terminal, chargez les données de départ dans l'émulateur :

```bash
docker compose run --rm -w /workspace dev node scripts/seed.mjs
```

| Quoi | Adresse |
|---|---|
| L'app | http://localhost:8100/tabs/carte |
| Interface des émulateurs (comptes, base) | http://localhost:4000 |
| Serveur de vérification | http://localhost:8787 |

Vue téléphone : Chrome, F12, puis Cmd+Shift+M (Ctrl+Shift+M). Arrêt : `Ctrl+C` puis `docker compose down` (les données de l'émulateur sont gardées dans `emulator-data/`).

Le build choisit tout seul son backend : **développement** = émulateurs Docker (http autorisé), **production** = vrai Firebase et serveur en ligne (https uniquement). Voir `app/src/app/core/firebase.config.ts`.

### 6.2 Version web en ligne

```bash
docker compose run --rm -w /workspace/app dev npx ng build
npx firebase-tools@latest deploy --only hosting --project prod
```

Le site est publié sur https://walkwise-tunisia.web.app. Raccourci : `cd app && npm run web:deploy`.

### 6.3 Application Android (APK)

```bash
# Production (vrai Firebase), APK signé avec la clé de secrets/ (voir section 12)
docker compose run --rm -w /workspace/app dev npx ng build
docker compose run --rm -w /workspace/app dev npx cap sync android
cd app/android
JAVA_HOME="$(/usr/libexec/java_home -v 21)" ./gradlew assembleRelease
#   -> app/android/app/build/outputs/apk/release/app-release.apk
```

- **Java 21 obligatoire** pour Gradle 8.14 : le Java fourni avec les versions récentes d'Android Studio (Java 25) échoue avec `Unsupported class file major version 69`. Installation sur Mac : `brew install --cask temurin@21` (ou Temurin 21 sur adoptium.net). Sous Linux ou Windows, faire pointer `JAVA_HOME` vers un JDK 21.
- Après un essai avec un autre Java, arrêter l'ancien Gradle : `./gradlew --stop`.
- **Pour tester avec les émulateurs du PC** : faites un build de développement, puis `WALKWISE_DEV=1 npx cap sync` (raccourci `npm run cap:dev`). Lancez ensuite l'app depuis Android Studio, et réglez l'adresse IP du PC dans le menu Démo.

### 6.4 Application iPhone (IPA)

Compilée sur un Mac de GitHub, sans Mac récent : onglet **Actions** → **iOS (IPA pour Sideloadly)** → **Run workflow** (mode `production`). Puis installation avec Sideloadly et un Apple ID gratuit (à renouveler tous les 7 jours). Notice : [docs/ios.md](docs/ios.md).

---

## 7. Backend : installation et exécution

### 7.1 Firebase (comptes et base de données)

**En local**, les émulateurs démarrent avec `docker compose up firebase` (section 6.1). Ils relisent `firestore.rules` à chaque modification.

**En production** (projet `walkwise-tunisia`) :

```bash
# Règles de sécurité et index
npx firebase-tools@latest login
npx firebase-tools@latest deploy --only firestore --project prod

# Données de départ (clé du compte de service dans secrets/, jamais dans Git)
docker compose run --rm -w /workspace dev node scripts/seed.mjs --prod secrets/service-account.json --purge-exemples
```

`--purge-exemples` supprime d'abord les anciennes données d'exemple. Le script ne touche pas aux lieux ajoutés depuis l'app par l'admin, et le relancer met à jour sans créer de doublons.

**Administrateur** : le compte `ahmed.hajsaid@supcom.tn`, e-mail vérifié. Pour ajouter un admin :
- côté base : un document `admins/{uid}` dans Firestore ;
- dans l'interface : son e-mail dans `app/src/app/core/admin.config.ts`.

**Compte administrateur de démonstration** (par exemple pour le jury) : le script crée le compte, marque son e-mail vérifié et écrit `admins/{uid}`. Mot de passe de 6 caractères minimum (règle Firebase).

```bash
docker compose run --rm -w /workspace dev node scripts/compte-admin.mjs --prod secrets/service-account.json admin@admin.com <mot de passe>
# Après l'évaluation : supprimer le compte et ses droits
docker compose run --rm -w /workspace dev node scripts/compte-admin.mjs --prod secrets/service-account.json admin@admin.com --supprimer
```

### 7.2 Serveur de vérification (`verif/`)

**En local** : copiez `verif/.dev.vars.example` en `verif/.dev.vars` et mettez-y une clé Gemini gratuite (https://aistudio.google.com). Puis lancez `docker compose up verif`. Sans clé, les signalements sont publiés « non analysés ».

**En production** (Cloudflare Workers, offre gratuite) :

```bash
cd verif
npm install
npx wrangler login
npx wrangler deploy --env production
# Secrets, une fois (lus directement dans les fichiers, sans s'afficher)
npx wrangler secret put SERVICE_ACCOUNT_JSON --env production < ../secrets/service-account.json
grep '^GEMINI_API_KEY=' .dev.vars | cut -d= -f2- | npx wrangler secret put GEMINI_API_KEY --env production
```

Adresse : https://walkwise-verif-production.walkwise-tn.workers.dev. Réglages (`wrangler.toml`) :
- `LIMITE_JOUR` (5), `DISTANCE_MAX_M` (150) et `DELAI_MAX_MIN` (15) ;
- `GEMINI_MODEL` ;
- `SI_IA_INDISPONIBLE` (`publier` ou `refuser`).

Détails : [verif/README.md](verif/README.md).

---

## 8. API

### API développée : serveur de vérification

| Méthode | Endpoint | Rôle |
|---|---|---|
| `GET` | `/` | État du serveur |
| `POST` | `/signalements` | Vérifie puis publie un signalement |

`POST /signalements`, en-tête `Authorization: Bearer <jeton d'identité Firebase>`, corps JSON :

```json
{ "type": "inondation", "lat": 36.8912, "lng": 10.1834, "photo": "data:image/jpeg;base64,…",
  "exif": { "date": "2026-12-21T10:42:05", "lat": 36.8912, "lng": 10.1834 },
  "appareil": { "lat": 36.8912, "lng": 10.1834, "acc": 12, "t": "2026-12-21T10:42:07Z" } }
```

Option `"demo": true` (administrateurs seulement, sinon `403`) : publié sans contrôle des métadonnées ni de l'IA, hors limite du jour, visible 1 h, avec `verif.statut` = `demo`.

Étapes : jeton valide → moins de 5 signalements aujourd'hui → photo prise il y a moins de 15 min, à moins de 150 m → contenu analysé par Gemini → écriture du signalement, de sa photo et d'une notification admin. Réponses :

| `statut` | Signification |
|---|---|
| `publie` | Publié (`id`, `verif.statut` : `conforme`, `incertain` ou `non_verifie`, `restant` du jour) |
| `reprendre` | L'IA hésite : reprendre la photo (au 2e essai, publié quand même) |
| `refuse` | Refusé, avec `raison` et `etape` (`metadonnees`, `ia`, `ia_indisponible`) |
| `limite` | 5 signalements publiés aujourd'hui |

Codes HTTP : `200`, `400` (demande invalide), `401` (pas connecté), `403` (mode démo sans être admin), `404`, `500`.

### Données (Firestore, via le SDK)

| Collection | Lecture | Écriture |
|---|---|---|
| `points_eau_repos`, `zones_ombre`, `zones_pluie` | tout le monde | admin |
| `signalements` (+ `votes/{uid}`, `photos/main`) | tout le monde | création : serveur de vérification uniquement ; votes : utilisateur connecté (un par personne, pas sur son propre signalement) ; suppression : admin |
| `notifications_admin` | admin | serveur de vérification ; admin (marquer comme vu, supprimer) |
| `users/{uid}` | le propriétaire | le propriétaire |
| `admins/{uid}`, `quotas`, `verif_tentatives` | — | console Firebase / serveur uniquement |

### API externes

| API | Rôle | Endpoint principal |
|---|---|---|
| OpenRouteService | Tracés piétons, instructions, contournement des zones de pluie (`avoid_polygons`) | `POST /v2/directions/foot-walking/geojson` |
| Open-Meteo | Prévisions heure par heure et sur 7 jours | `GET /v1/forecast` |
| Nominatim | Recherche d'adresse autour de la zone pilote | `GET /search` |
| Google Gemini | Analyse du contenu des photos (côté serveur) | `POST /v1beta/models/{modèle}:generateContent` |

---

## 9. Données

| Fichier | Contenu |
|---|---|
| `data/points_eau_repos.json` | 28 points : bancs et points d'eau relevés sur le terrain, abribus et fontaines notés « (estimé) », à vérifier sur place |
| `data/zones_ombre.json` | Zones d'ombre ajoutées à la main (arbres non cartographiés). L'essentiel de l'ombre vient du calcul sur les bâtiments |
| `data/zones_pluie.json` | 34 zones de flaques et de boue (rayon 20 m) : entrée ouest, avenue devant Sup'Com, accès nord, carrefour est |
| `app/src/assets/ombre/batiments.json` | 16 600 bâtiments et 27 arbres, générés par `scripts/extraire-batiments.mjs` (OpenStreetMap + Overture Maps) |

Les fichiers `data/*.json` sont la source de vérité. L'admin peut aussi modifier les données directement dans l'app ; pensez alors à reporter les changements dans ces fichiers.

---

## 10. Tests

```bash
# Application (Vitest) : ombre, itinéraires, zones de pluie, navigation, statistiques,
# préférences, alertes de pluie, démo, hors ligne, validation des zones
docker compose run --rm -w /workspace/app dev npx ng test --no-watch

# Serveur de vérification (node:test) : jeton, limite, métadonnées, verdicts de l'IA, Gemini indisponible, mode démo
docker compose run --rm -w /workspace/verif verif sh -c "npm install && npm test"
```

---

## 11. Menu Démo (présentation)

Le bouton **🎬 Démo** (bordure violette en pointillés) regroupe ce qui sert à la présentation et aux tests :

| Option | Effet |
|---|---|
| **Météo des prochaines heures** : Réelle / Normale / Pluvieuse / Chaude | Appliquée partout : carte, écran Météo et **calcul des itinéraires** (Pluvieuse : zones de boue affichées et contournées ; Chaude : ombre et points d'eau privilégiés) |
| **Moment** : Réel / Jour / Nuit | L'app se croit à 11 h 30 ou à 21 h : ombres, scores et éclairage de la carte visibles quelle que soit l'heure réelle |
| **Marche simulée** | Pendant la navigation, la position avance seule le long du trajet |
| **Tester l'alerte de pluie** | Notification d'essai dans 5 secondes (téléphone) |

**Signalement de démonstration (administrateurs)** : sur l'écran Signaler, le bouton **🎬** à côté de « Valider le signalement » publie sans vérification par l'IA ni contrôle de la photo, pour **1 heure** seulement (badge « 🎬 Démo · 1 h », les confirmations ne le prolongent pas). Le serveur refuse ce mode à tout compte qui n'est pas administrateur : le bouton seul ne donne aucun droit.

---

## 12. Configuration et secrets

| Fichier | Contenu | Dans Git ? |
|---|---|---|
| `app/src/app/core/firebase.config.ts` | Configuration du projet Firebase de production (identifiants publics) | Oui |
| `app/src/app/core/walkwise.config.ts` | Clé OpenRouteService, zone pilote, adresse des émulateurs | Oui |
| `app/src/app/core/verif.config.ts` | Adresse du serveur de vérification en production | Oui |
| `verif/.dev.vars` | Clé Gemini | **Non** |
| `secrets/service-account.json` | Clé du compte de service Firebase (tous les droits sur la base) | **Non** |
| `secrets/walkwise-release.jks`, `secrets/keystore.properties` | Clé de signature de l'APK et son mot de passe | **Non** |

Les clés `AIza…` de Firebase (web, `google-services.json`, `GoogleService-Info.plist`) sont publiques par nature. Ce sont les règles Firestore qui protègent les données. Les fichiers marqués « Non » sont ignorés par Git : il faut les sauvegarder hors de l'ordinateur.

---

## 13. Dépannage

| Symptôme | Cause et solution |
|---|---|
| `You installed esbuild for another platform` | `node_modules` installé pour Linux par Docker : faire le build dans Docker (`docker compose run --rm -w /workspace/app dev npx ng build`), ne pas lancer `npm install` sur le Mac. |
| Profil ou Signalement bloqué sur « Chargement… » (téléphone, développement) | Le téléphone ne joint pas les émulateurs du PC : même Wi-Fi, bonne adresse IP dans le menu Démo. En production, ce problème n'existe pas. |
| « Serveur de vérification injoignable » | Local : `docker compose up verif` (USB : `adb reverse tcp:8787 tcp:8787`). Production : vérifier le déploiement Cloudflare. |
| « Photo sans date de prise de vue » | Image venant d'un PC ou d'une capture d'écran : prendre la photo avec l'appareil photo du téléphone. |
| Les statistiques du Profil affichent une erreur | Règles Firestore ou index pas encore déployés : `npx firebase-tools@latest deploy --only firestore --project prod`. |
| « Ombre estimée selon l'heure » | `batiments.json` absent ou zone sans bâtiments connus : relancer l'extraction. |
| « Tracés estimés » | OpenRouteService injoignable ou clé absente. |
| Carte sombre, pas de score d'ombre | Soleil couché à l'heure choisie : normal. Pour la démo : menu Démo → Moment → Jour. |
| L'APK ne s'installe pas par-dessus une ancienne version | Clé de signature différente : désinstaller l'ancienne version. |
| `the attribute 'version' is obsolete` (Docker) | Simple avertissement. |

---

## 14. Limites connues et suite du projet

**Limites connues**

- Hauteur des bâtiments connue pour une petite partie seulement (tags OpenStreetMap). Ailleurs, l'app prend une valeur par défaut réaliste (9 m, 7 m pour une maison, 3 m pour un abri), et l'écran indique toujours si l'ombre est « calculée » ou « estimée ».
- Arbres approximés par des disques, relief ignoré, ombre supposée fixe pendant le trajet.
- Les positions sont issues d'un relevé sur carte, avec une précision de l'ordre de 10 m. Les lieux notés « (estimé) » sont à vérifier sur place.
- La clé OpenRouteService est incluse dans l'app (acceptable pour un prototype, offre gratuite).
- Sur iPhone, l'installation avec un Apple ID gratuit est à renouveler tous les 7 jours.

**Suite prévue**

- Notifications push (nouveau signalement sur mon trajet, signalement confirmé, alerte admin). Sur iPhone, elles demandent un compte développeur Apple.
- Compléter les hauteurs (`building:levels`) dans OpenStreetMap sur le trajet de démo, puis relancer l'extraction.
- Protocole de validation de l'ombre sur le terrain : 10 points × 3 heures, objectif ≥ 80 % de concordance.
- Faire passer les itinéraires par le serveur pour retirer la clé OpenRouteService de l'app.
- Étendre l'app à d'autres zones (campus, centre-ville).
