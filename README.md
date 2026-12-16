# WalkWise Tunisia

Application mobile qui aide les piétons à choisir leur trajet selon la **chaleur (ombre)**, la **pluie**, les **inondations** et les **signalements de la communauté**.

Projet **Mobile Dev Project**, SUP'COM. Zone pilote : **Technopôle d'El Ghazala** (Ariana).

Équipe : _à compléter_

---

## 1. État actuel de la version

Cette version est un **prototype web de l'écran Carte**, exécuté dans Docker. Il n'y a pas encore de build Android.

| Fonctionnalité | État |
|---|---|
| Écran **Carte** (Leaflet + OpenStreetMap, centrée sur El Ghazala) | Fait |
| Recherche d'une destination (Nominatim, limitée à ~4 km autour de la zone pilote) | Fait |
| Bouton « Ma position » (géolocalisation) | Fait |
| Filtres : Eau et repos, Signalements, Ombre | Fait |
| Points d'eau et de repos, zones d'ombre (lecture depuis Firestore) | Fait (données d'exemple, à remplacer par un relevé terrain) |
| Affichage des signalements actifs (non expirés) | Fait (aucun signalement n'existe tant que le formulaire n'est pas codé) |
| Firebase Auth + Firestore (émulateurs locaux) et règles de sécurité | Fait |
| Onglets **Signalement**, **Météo**, **Profil** | Pages vides (placeholders) |
| Connexion (email et Google) | Fait (Google natif sur Android via `@capacitor-firebase/authentication`, nécessite un vrai projet Firebase, pas les émulateurs) |
| Mode administrateur : ajout / suppression de points d'eau, de repos et de zones d'ombre depuis la carte | Fait (compte `ahmed.hajsaid@supcom.tn`, email vérifié) |
| Formulaire de signalement, confirmer / infirmer | À faire |
| Itinéraires rapide / confortable (OpenRouteService) et score d'ombre | Fait : score d'ombre calculé (bâtiments et arbres OSM + soleil, section 10 ter) dès que `batiments.json` est généré ; sinon estimation horaire |
| Météo et mode pluie (Open-Meteo) | À faire |
| Alertes de pluie (Firebase FCM) | À faire |
| Build et test sur Android (Capacitor + Android Studio) | À faire |

---

## 2. Stack technique

| Besoin | Outil |
|---|---|
| App mobile | Ionic 9 + Angular 22 (composants standalone) + Capacitor |
| Carte | Leaflet **1.9.4** + OpenStreetMap |
| Recherche de lieux | Nominatim (OpenStreetMap) |
| Géolocalisation | `@capacitor/geolocation` |
| Backend | Firebase : Authentication + Firestore |
| Environnement de développement | Docker (Node, Ionic CLI, Firebase CLI, Java pour l'émulateur Firestore) |

Points d'attention sur les versions :

- **Ionic 9** : les composants s'importent depuis `@ionic/angular` (et non `@ionic/angular/standalone`, qui n'existe plus).
- **AngularFire 22** est utilisé en version candidate (`@angular/fire@next`) car la version stable 21 ne supporte pas Angular 22. `firebase` doit être en version 12.18.0 ou plus.
- **Ne pas passer à Leaflet 2** : le code utilise la syntaxe de Leaflet 1 (`L.map`, `L.marker`, etc.).
- Les tuiles OpenStreetMap et Nominatim sont adaptés au développement. Leurs politiques d'usage imposent des limites pour une vraie diffusion.

---

## 3. Prérequis

- **Docker Desktop récent** (Mac, Windows ou Linux), avec la commande **`docker compose`** (avec un espace). Les très anciennes versions (par exemple Docker 19.03) ne l'ont pas : mets Docker Desktop à jour.
- **Git**.
- Un navigateur basé sur Chrome (pour la vue téléphone des outils de développement).

Rien d'autre à installer : Node, Ionic et la Firebase CLI sont dans l'image Docker.

Ports utilisés (ils doivent être libres) : `8100`, `4000`, `4400`, `4500`, `8080`, `9099`.

---

## 4. Lancer le projet (rejoindre le projet)

Dans le dossier du projet :

```bash
# 1) Récupérer le projet
git clone https://github.com/ahmed-hjs/WalkWise
cd walkwise

# 2) Installer les dépendances de l'app (une seule fois, quelques minutes)
docker compose run --rm -w /workspace/app dev npm install

# 3) Démarrer l'app et les émulateurs Firebase (laisser ce terminal ouvert)
docker compose up dev firebase
```

Attends dans les logs le message `Application bundle generation complete`, sans `ERROR`. Le premier démarrage prend une à deux minutes.

Dans un **deuxième terminal**, dans le même dossier, remplis la base locale :

```bash
# 4) Charger les points d'eau/repos et les zones d'ombre
docker compose run --rm -w /workspace dev node scripts/seed.mjs
```

Ouvre ensuite :

| Quoi | Adresse |
|---|---|
| L'app | http://localhost:8100/tabs/carte |
| Émulateurs Firebase (interface) | http://localhost:4000 |

Pour la vue téléphone : dans Chrome, F12, puis l'icône d'appareil (ou Cmd+Shift+M sur Mac).

### Arrêter

`Ctrl+C` dans le terminal de l'étape 3, puis :

```bash
docker compose down
```

Un arrêt avec `Ctrl+C` sauvegarde les données des émulateurs dans `emulator-data/` (ignoré par Git).

### Relancer les fois suivantes

```bash
docker compose up dev firebase
```

Le seed n'est à relancer que si la base locale a été vidée ou si `data/*.json` a changé.

---

## 5. Vérifier que tout fonctionne

1. `docker compose ps` : les services `dev` et `firebase` sont `Up`.
2. http://localhost:8100/tabs/carte affiche :
   - quatre onglets en bas : Carte, Signalement, Météo, Profil ;
   - une carte OpenStreetMap centrée sur El Ghazala, avec un cercle en pointillés (zone pilote) ;
   - après le seed : 6 pastilles (points d'eau et de repos) et 4 cercles colorés (zones d'ombre).
3. Interactions : cliquer sur une pastille (popup), activer ou désactiver les trois filtres, taper un lieu puis Entrée dans la recherche, appuyer sur le bouton de position (le navigateur demande l'autorisation).
4. http://localhost:4000, onglet Firestore : `points_eau_repos` contient les points et `zones_ombre` les zones.
5. Console du navigateur (F12) : pas d'erreur rouge.

---

## 6. Structure du projet

```
walkwise/
├── Dockerfile                 # image de développement
├── docker-compose.yml         # services : dev (Ionic), firebase (émulateurs)
├── firebase.json              # configuration des émulateurs
├── .firebaserc                # projet Firebase (demo-walkwise en local)
├── firestore.rules            # règles de sécurité Firestore
├── firestore.indexes.json
├── data/
│   ├── points_eau_repos.json  # points d'eau, bancs, abris
│   └── zones_ombre.json       # zones d'ombre avec score
├── scripts/
│   ├── seed.mjs               # charge data/*.json dans l'émulateur
│   ├── setup-all.sh           # création initiale du projet (déjà faite)
│   ├── step4.sh               # installe l'écran Carte (utilisé par setup-all.sh)
│   └── fix-map.js             # correctif de taille de la carte
├── templates/                 # fichiers copiés dans app/ par setup-all.sh
└── app/                       # projet Ionic + Angular
    └── src/app/
        ├── core/              # config (walkwise.config.ts), Firebase, modèles
        ├── tabs/              # barre d'onglets
        └── pages/             # carte, signaler, meteo, profil
```

Les scripts `repair.sh`, `fix-deps.sh`, `fix-ionic.sh` et `init.sh`, s'ils sont présents, étaient des correctifs ponctuels : tu peux les supprimer.

### Configuration (`app/src/app/core/walkwise.config.ts`)

- `useEmulators` : `true` pour utiliser les émulateurs Docker (uniquement en mode développement).
- `emulatorHost` : `localhost` sur ton PC. Pour tester depuis un téléphone, mets l'adresse IP locale du PC.
- `firebase` : valeurs factices pour les émulateurs. Pour un vrai projet Firebase, remplace-les par la configuration web du projet.
- `pilotZone` : nom, centre (latitude, longitude), rayon et zoom de la zone pilote. Les coordonnées sont **approximatives** : à vérifier sur OpenStreetMap.

---

## 7. Données

### Modèle Firestore

| Collection | Contenu | Lecture | Écriture |
|---|---|---|---|
| `points_eau_repos` | `nom`, `type` (`eau` / `banc` / `abri`), `lat`, `lng`, `verifieLe?` | tout le monde | admin |
| `zones_ombre` | `nom`, `lat`, `lng`, `rayon` (m), `score` (0-100), `source?` | tout le monde | admin |
| `signalements` | `type` (`ombre` / `boue` / `inondation` / `trottoir`), `lat`, `lng`, `authorId`, `createdAt`, `expiresAt` (7 jours max), `note?` (280 car. max), `photoUrl?` | tout le monde | création : utilisateur connecté ; suppression : auteur ou admin ; modification : admin |
| `signalements/{id}/votes/{uid}` | `value` (`confirm` / `infirm`) | tout le monde | un vote par utilisateur connecté |
| `users/{uid}` | profil | le propriétaire | le propriétaire |
| `admins/{uid}` | document de marquage d'un administrateur | le propriétaire | personne (création manuelle) |

Le score d'ombre va de 0 (plein soleil) à 100 (très ombragé). C'est une **estimation manuelle** pour le MVP.

Pour devenir administrateur en local : dans http://localhost:4000, onglet Firestore, crée la collection `admins` avec un document dont l'ID est l'UID de l'utilisateur.

### Remplacer les données d'exemple par des données réelles

Les 6 points et 4 zones fournis sont **fictifs** (noms en « EXEMPLE »). Il faut les remplacer par un relevé terrain.

1. Repère chaque lieu et note ses coordonnées : sur openstreetmap.org, clic droit puis « Afficher l'adresse » ; sur Google Maps, clic droit puis clic sur les coordonnées pour les copier.
   La **latitude** vient en premier (≈ 36.89), la **longitude** en second (≈ 10.18), avec un **point** comme séparateur décimal.
2. Remplace le contenu de `data/points_eau_repos.json` et `data/zones_ombre.json` (sans le champ `"exemple": true`).
3. Recharge la base locale :

```bash
docker compose run --rm -w /workspace dev node scripts/seed.mjs --reset
```

`--reset` vide d'abord `points_eau_repos` et `zones_ombre`. Sans cette option, les nouveaux documents s'ajoutent aux anciens. Le script vérifie les fichiers avant d'écrire et s'arrête avec un message clair en cas d'erreur (virgule décimale, latitude et longitude inversées, type invalide, identifiant en double).

Modèles :

```json
{ "id": "eau-01", "nom": "Nom du lieu", "type": "eau", "lat": 36.8900, "lng": 10.1800, "verifieLe": { "$date": "2026-12-01" } }
```
```json
{ "id": "ombre-01", "nom": "Nom du tronçon", "lat": 36.8900, "lng": 10.1800, "rayon": 80, "score": 70, "source": "manuel" }
```

(`type` d'un point : `eau`, `banc` ou `abri` ; les valeurs numériques ci-dessus sont des modèles à remplacer par les tiennes.)

### Bon à savoir

- Les fichiers `data/*.json` sont la **source de vérité** : ils sont dans Git. La base de l'émulateur est locale (`emulator-data/` n'est pas dans Git), donc **chaque personne lance le seed** de son côté.
- Pour tout remettre à zéro : `docker compose down`, `rm -rf emulator-data`, puis relancer l'app et le seed.

---

## 8. Dépannage

| Symptôme | Cause et solution |
|---|---|
| `docker: 'compose' is not a docker command` | Docker trop ancien : mets à jour Docker Desktop. |
| `the attribute 'version' is obsolete` | Simple avertissement, à ignorer. |
| `Could not find import/export metadata file, skipping data import!` | Normal au premier démarrage (pas encore de `emulator-data/`). Disparaît après un arrêt propre avec `Ctrl+C`. |
| `Cannot find module '@ionic/angular/standalone'` | Ionic 9 : importer depuis `@ionic/angular`. |
| Conflit de dépendances (`ERESOLVE`) avec `@angular/fire` | Angular 22 demande `@angular/fire@next` (version 22). |
| `Could not find the '@angular/build:dev-server' builder` | Dépendances non installées : lance `docker compose run --rm -w /workspace/app dev npm install`. |
| `spawn ps ENOENT` | La commande `ps` manque dans l'image : le `Dockerfile` doit installer le paquet `procps`. |
| La zone de la carte est noire / vide | Le conteneur de la carte a une hauteur de 0 : vérifier que `scripts/fix-map.js` a bien été appliqué à `carte.page.ts` et `carte.page.scss`. |
| La carte s'affiche mais sans pastilles | Le seed n'a pas été lancé, ou l'émulateur Firestore est arrêté. Lance le seed puis recharge la page. |
| Port déjà utilisé (8100, 4000, 8080, 9099) | Arrête le programme qui l'occupe, ou `docker compose down` puis relance. |
| Scripts `.sh` qui échouent sous Windows | Fins de ligne CRLF : ajouter un fichier `.gitattributes` contenant `*.sh text eol=lf`. |
| Fichiers appartenant à `root` (Linux) | `sudo chown -R $USER .` |

---

## 9. Créer le projet depuis zéro (déjà fait)

Cette étape n'est **pas** nécessaire pour rejoindre le projet. Elle sert uniquement si le dossier `app/` n'existe pas :

```bash
docker compose run --rm -w /workspace dev bash scripts/setup-all.sh
```

Le script crée le projet Ionic, installe les dépendances (AngularFire 22, Leaflet, géolocalisation), branche Firebase et installe l'écran Carte. Il refuse de s'exécuter si `app/` existe déjà. Il n'a pas été retesté de bout en bout après les derniers correctifs.

---

## 10. Passer à un vrai projet Firebase (plus tard)

1. Console Firebase : créer un projet, activer **Authentication** (email/mot de passe et Google) et **Firestore**.
2. Ajouter une application Web et copier sa configuration dans `walkwise.config.ts` (bloc `firebase`).
3. Remplacer `demo-walkwise` par l'identifiant du projet dans `.firebaserc`.
4. Déployer les règles :
   ```bash
   docker compose run --rm firebase firebase login --no-localhost
   docker compose run --rm firebase firebase deploy --only firestore:rules
   ```
5. Charger les données (`data/*.json`) dans le vrai projet : le script `seed.mjs` ne cible que l'émulateur et devra être adapté.

---

## 10 bis. Signalements (écrans 6, 7 et 8 du prototype)

| Étape | Où |
|---|---|
| Formulaire en 2 clics (type, position, photo facultative) puis « Merci ! #WW-XXXX » | onglet Signalement : `pages/signaler/` |
| Détail d'un signalement : badges, validité 24 h, Confirmer / Infirmer / Annuler | toucher une épingle sur la carte : `pages/carte/report-sheet.component.*` |
| Écritures Firestore (création, votes, photo) | `core/report.service.ts` |
| Sécurité (un vote par personne, compteurs vérifiés, validité prolongée par une confirmation) | `firestore.rules`, bloc `signalements` |

- Un signalement vit 24 h ; chaque nouvelle confirmation le renouvelle (plafond : 7 jours après la création).
- Après 3 infirmations, il disparaît de la carte et des calculs d'itinéraire.
- La photo est réduite (JPEG, 1024 px max) et stockée dans `signalements/{id}/photos/main` : Cloud Storage n'est pas utilisé.
- Les émulateurs rechargent `firestore.rules` tout seuls ; pas besoin de les redémarrer.

---

## 10 ter. Calcul d'ombre (étapes 3 et 4 du dossier technique)

Principe : lancer de rayons 2.5D. Un point du trajet est à l'ombre si, en regardant vers le soleil, on rencontre une façade plus haute que le rayon à cet endroit. Position du soleil : **SunCalc** (local, sans réseau). Bâtiments et arbres : **OpenStreetMap**, extraits une fois et embarqués dans l'app (aucun appel réseau pendant l'usage).

### Étape 3 : générer les données (une fois, puis à chaque amélioration d'OSM)

```bash
docker compose run --rm -w /workspace dev node scripts/extraire-batiments.mjs --telecharger --email ton.email@supcom.tn
```

- Télécharge depuis Overpass les bâtiments et arbres dans un rayon de 1 800 m autour de la zone pilote (`data/osm/osm-brut.json`, ignoré par Git), puis écrit **`app/src/assets/ombre/batiments.json`** (à committer : l'app en a besoin).
- Affiche le **% de bâtiments dont la hauteur est connue** (tag `height` ou `building:levels`). À noter dans le rapport. Sinon : 9 m par défaut (3 m pour garages et abris, 7 m pour une maison).
- Relancer sans `--telecharger` ré-extrait le fichier brut déjà présent, sans réseau.
- Si Overpass répond 429 ou 504 : réessayer plus tard, ou ajouter `--serveur https://overpass.kumi.systems/api/interpreter`.
- Pour améliorer les hauteurs : ajouter `building:levels` sur les bâtiments du Technopôle sur openstreetmap.org, puis relancer avec `--telecharger`.

### Combler les quartiers sans bâtiments dans OSM : Overture Maps

Beaucoup de quartiers ont leurs rues dans OSM mais pas leurs bâtiments. **Overture Maps** contient les bâtiments OSM (avec leurs hauteurs) **plus** les empreintes détectées sur images satellite (Microsoft, Google).

```bash
# 1) Télécharger les bâtiments Overture de la zone (conteneur Python jetable, 1 à 2 min)
docker run --rm -v "$PWD":/w -w /w python:3.12-slim sh -c "pip install -q overturemaps && overturemaps download --bbox=10.1631,36.8745,10.2035,36.9071 -f geojson -t building -o data/osm/overture-batiments.geojson"
# 2) Extraire : bâtiments Overture + arbres OSM (data/osm/osm-brut.json)
docker compose run --rm -w /workspace dev node scripts/extraire-batiments.mjs --overture data/osm/overture-batiments.geojson
```

Le bilan indique la part de chaque source (OpenStreetMap, Microsoft, Google). La carte affiche alors « Bâtiments © Overture Maps Foundation » (mention obligatoire).

### Trous dans les données, coucher du soleil, ombres sur la carte

- Un point du trajet sans aucun bâtiment connu à moins de 60 m n'est **pas** compté « plein soleil » : il prend l'estimation horaire. L'écran indique « Ombre calculée sur X % du trajet, estimée ailleurs ».
- Après le coucher du soleil (SunCalc), pas de score d'ombre : « Soleil couché : l'ombre ne compte pas », le plus court est recommandé.
- Sur l'écran des itinéraires, les **ombres portées** des bâtiments et des arbres sont dessinées pour l'heure choisie : utile pour vérifier le calcul sur le terrain (protocole de validation).

### Étape 4 : le calcul dans l'app

| Fichier | Rôle |
|---|---|
| `core/ombre.ts` | Soleil (SunCalc), test d'ombre d'un point (`ombrePoint`, version directe), `IndexOmbre` (grille de 25 m, rapide) ; arbres = disques décalés à l'opposé du soleil |
| `core/ombre.service.ts` | Charge `assets/ombre/batiments.json` une fois ; absent = repli sur l'estimation horaire |
| `core/itinerary.service.ts` | `evaluate()` : par point, max(zones manuelles admin, bâtiment 0,9, arbre 0,65) ; `choose()` : l'ombre pèse moins par ciel couvert (≥ 50 %) |
| `core/weather.service.ts` | Ajout de la couverture nuageuse (`cloud_cover`, Open-Meteo) |
| `core/ombre.spec.ts` | Tests : soleil d'hiver à midi, mur au sud/nord, 9 h vs 15 h, arbres, index = version directe, intégration dans `evaluate()` |

Lancer les tests : `docker compose run --rm -w /workspace/app dev npx ng test --no-watch`.

L'écran des itinéraires indique la source : « Ombre calculée à 15 h : bâtiments et arbres OpenStreetMap… » ou « Ombre estimée selon l'heure » (fichier absent), et « Ciel couvert : l'ombre compte moins ».

Limites (à annoncer) : hauteur constante par bâtiment, relief ignoré, arbres approximés, ombre supposée fixe pendant le trajet. Les zones d'ombre manuelles (mode admin) complètent ce qu'OSM ne contient pas (auvents, arcades, arbres non cartographiés).

## 10 quater. Vérification des signalements (photo en direct, métadonnées, IA)

Un signalement n'est publié qu'après passage par le **serveur de vérification** (`verif/`, Cloudflare Worker gratuit) : identité, limite de 5 par jour, métadonnées de la photo (prise il y a moins de 15 min, à moins de 150 m) et contenu analysé par **Google Gemini** (offre gratuite). Si l'IA hésite, l'app demande une nouvelle photo ; à la 2e hésitation, le signalement est publié. Chaque publication crée une notification pour l'admin, qui peut supprimer le signalement.

- La photo est **obligatoire** et prise avec l'appareil photo (attribut `capture` : pas de galerie sur téléphone).
- Démarrage local : clé Gemini dans `verif/.dev.vars`, puis `docker compose up firebase verif`. Tablette en USB : `adb reverse tcp:8787 tcp:8787`.
- Détails, limites et mise en ligne : [verif/README.md](verif/README.md).

## 10 quinquies. Navigation guidée et menu Démo

- **Navigation guidée** (écran 5) : « Démarrer la navigation » suit la position (GPS) le long du tracé choisi : instruction suivante (« Dans 120 m · Tournez à droite sur … », fournie en français par OpenRouteService, ou déduite du tracé s'il est estimé), temps et distance restants, heure d'arrivée, part d'ombre des 200 prochains mètres, alerte si l'on s'éloigne de plus de 40 m (« Recalculer »), écran d'arrivée. Logique dans `core/navigation.ts` (testée).
- **Menu « 🎬 Démo »** (carte, itinéraires, navigation) : regroupe ce qui sert à la présentation et que l'utilisateur réel ne voit pas : météo simulée (Pluie, Canicule) et **marche simulée** (la position avance seule le long du trajet, sans GPS). Le bouton affiche la simulation active (« Démo · Pluie »).
- Sans GPS, aucune position n'est supposée : la page Signalement demande « Ma position » ou « Choisir » sur la carte, et le comparateur demande le point de départ.

## 10 sexies. iPhone (démo)

Le même code tourne sur iOS grâce à Capacitor (`app/ios/`). Sous macOS Ventura, Xcode 26 n'est pas disponible : l'app est compilée sur un Mac de GitHub (`.github/workflows/ios.yml`, lancement manuel depuis l'onglet Actions), puis installée avec Sideloadly et un Apple ID gratuit. Notice complète : [docs/ios.md](docs/ios.md). Connexion Google désactivée sur iPhone tant que `GoogleService-Info.plist` n'est pas ajouté (la connexion par email fonctionne). L'adresse IP du Mac est modifiable depuis le menu 🎬 Démo, sans recompiler.

## 11. Prochaines étapes

1. ~~Itinéraires rapide / confortable avec OpenRouteService et calcul du score d'ombre~~ : fait (section 10 ter). Reste à générer `batiments.json` et à valider l'ombre sur le terrain (10 points × 3 heures, ≥ 80 % de concordance).
2. Météo et mode pluie avec Open-Meteo.
3. ~~Connexion et formulaire de signalement avec confirmation / infirmation~~ : fait (section 10 bis), à tester sur émulateur Android.
4. Alertes de pluie (Firebase FCM).
5. Build Android avec Capacitor (`ionic build`, `npx cap add android`, puis Android Studio sur le poste de développement : le SDK Android n'est pas dans l'image Docker).
