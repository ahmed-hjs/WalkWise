# WalkWise sur iPhone (démo, Apple ID gratuit)

Capacitor 8 demande Xcode 26, qui ne tourne pas sous macOS Ventura. On compile donc l'app **sur un Mac de GitHub** (gratuit), puis on l'installe sur l'iPhone avec **Sideloadly** et un **Apple ID gratuit**.

Limites d'Apple pour un Apple ID gratuit : l'app expire au bout de **7 jours** (il suffit de la réinstaller), elle n'est installable que sur tes propres appareils, 3 apps de ce type au maximum.

## 1. Une seule fois : préparer l'iPhone

1. Branche l'iPhone au Mac en USB et touche **Se fier** sur l'iPhone.
2. **Réglages → Confidentialité et sécurité → Mode développeur → activer** (l'iPhone redémarre). Si l'option n'apparaît pas, elle apparaîtra après la première installation (étape 3).

## 2. Compiler l'app (dans le cloud, ~10 à 15 min)

1. Vérifie l'adresse du Mac dans `app/src/app/core/walkwise.config.ts` (`nativeEmulatorHost`) : c'est l'IP du Mac sur le Wi-Fi (`ipconfig getifaddr en0`). Elle reste modifiable plus tard depuis le menu 🎬 Démo de l'app, sans recompiler.
2. Pousse le code sur GitHub (`git push`).
3. Sur la page du dépôt : onglet **Actions** → **iOS (IPA pour Sideloadly)** → **Run workflow** → **Run workflow**.
4. Quand l'exécution est verte : ouvre-la, section **Artifacts** en bas → **WalkWise-ios**. Tu obtiens un .zip : décompresse-le pour avoir `WalkWise.ipa`.

Si l'étape « Choisir Xcode 26 » échoue : dans `.github/workflows/ios.yml`, remplace `runs-on: macos-15` par `runs-on: macos-26`, pousse, relance. Pour toute autre erreur, copie les dernières lignes rouges du journal.

Dépôt privé : GitHub compte les minutes sur Mac plus cher (quota gratuit limité). Une compilation prend environ 10 à 15 min : quelques compilations par mois passent sans problème.

## 3. Installer sur l'iPhone avec Sideloadly

1. Télécharge Sideloadly sur https://sideloadly.io (version macOS) et ouvre-le, iPhone branché.
2. Glisse `WalkWise.ipa` dans Sideloadly, choisis ton iPhone, entre ton **Apple ID**, puis **Start**. (Tu peux utiliser un Apple ID secondaire si tu préfères.)
3. Sur l'iPhone : **Réglages → Général → VPN et gestion de l'appareil** → ton Apple ID → **Faire confiance**.
4. Ouvre WalkWise : accepte la **localisation** et l'accès au **réseau local** (indispensable pour joindre le Mac).

Tous les 7 jours : refais l'étape 3 avec le même fichier .ipa.

## 4. Le jour de la démo

1. Mac et iPhone sur **le même Wi-Fi**. (Certains Wi-Fi d'école isolent les appareils : dans ce cas, active le **partage de connexion** de l'iPhone, connecte le Mac dessus, puis mets la nouvelle IP du Mac dans le menu 🎬 Démo → « Ordinateur (émulateurs) ».)
2. Sur le Mac : `docker compose up firebase verif`.
3. Ouvre WalkWise sur l'iPhone et connecte-toi avec **email et mot de passe**.

## Ce qui diffère d'Android, pour l'instant

- **Connexion Google** désactivée sur iPhone : elle demande le fichier `GoogleService-Info.plist` du vrai projet Firebase. L'app affiche un message et la connexion par email fonctionne. Quand le fichier sera là : le mettre dans `app/ios/App/App/`, retirer `ios.includePlugins` de `app/capacitor.config.ts`, puis `npx cap sync ios`.
- **Photos des signalements** : à vérifier en premier. iOS peut retirer certaines métadonnées des photos transmises à l'app. Sans GPS dans la photo, le serveur utilise la position du téléphone (normal) ; si l'app répond « Photo sans date de prise de vue », il faudra passer au plugin caméra de Capacitor.
- La connexion http vers le Mac est autorisée par une exception de développement dans `app/ios/App/App/Info.plist` (`NSAppTransportSecurity`) : à retirer pour une version publiée.
