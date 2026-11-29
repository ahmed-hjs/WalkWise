#!/usr/bin/env bash
# Génère le projet Android (Capacitor) et ajoute les permissions de localisation.
# À lancer sur le PC (pas dans Docker) : Node 22+, JDK 21 et Android Studio installés.
#   bash scripts/android-setup.sh
set -euo pipefail
cd "$(dirname "$0")/../app"

npm install
npx ionic build
[ -d android ] || npx cap add android
npx cap sync android

MANIFEST=android/app/src/main/AndroidManifest.xml
for perm in ACCESS_FINE_LOCATION ACCESS_COARSE_LOCATION; do
  if ! grep -q "android.permission.$perm" "$MANIFEST"; then
    sed -i.bak "s#</manifest>#    <uses-permission android:name=\"android.permission.$perm\" />\n</manifest>#" "$MANIFEST"
  fi
done
rm -f "$MANIFEST.bak"

echo "OK. Ouvre Android Studio : npx cap open android"
echo "Émulateurs Firebase : nativeEmulatorHost dans app/src/app/core/walkwise.config.ts (10.0.2.2 sur émulateur, IP du PC sur téléphone)."
echo "Google Sign-In : ajoute android/app/google-services.json (projet Firebase réel + SHA-1) avant de tester."
