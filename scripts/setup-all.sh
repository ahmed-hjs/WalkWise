#!/usr/bin/env bash
set -euo pipefail
cd /workspace

if [ -d app ]; then echo "Le dossier app/ existe : fais d'abord rm -rf app"; exit 1; fi

# npm install avec repli si conflit de versions
ni() { npm install "$@" || npm install --legacy-peer-deps "$@"; }

echo "== 1/4 Création du projet Ionic =="
ionic start app tabs --type=angular-standalone --capacitor \
  --package-id=tn.supcom.walkwise --no-git --no-interactive --no-deps
cd app

echo "== 2/4 Dépendances =="
ni
ni "firebase@^12.18.0" "@angular/fire@next" leaflet @capacitor/geolocation
ni -D @types/leaflet

for p in @ionic/angular @angular/build @angular/fire @capacitor/geolocation leaflet; do
  [ -e "node_modules/$p" ] || { echo "MANQUANT après installation : $p"; exit 1; }
done

echo "== 3/4 Config Firebase =="
mkdir -p src/app/core
cp /workspace/templates/core/*.ts src/app/core/
if ! grep -q provideWalkwiseFirebase src/main.ts; then
  if grep -q "provideIonicAngular()" src/main.ts; then
    sed -i "s|provideIonicAngular(),|provideIonicAngular(),\n    ...provideWalkwiseFirebase(),|" src/main.ts
    sed -i "1i import { provideWalkwiseFirebase } from './app/core/firebase.providers';" src/main.ts
    echo "main.ts : Firebase branché."
  else
    echo "ATTENTION : main.ts a une forme inattendue."
  fi
fi

echo "== 4/4 Écran Carte (étape 4) =="
cd /workspace
sed -i 's/const lines = \[info.label\];/const lines: string[] = [info.label];/' \
  templates/step4/app/pages/carte/carte.page.ts
bash scripts/step4.sh

echo ""
echo "TERMINÉ."
