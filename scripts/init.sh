#!/usr/bin/env bash
# Exécuté DANS le conteneur : docker compose run --rm init
set -euo pipefail
cd /workspace

if [ -d app ]; then
  echo "Le dossier app/ existe déjà : initialisation annulée."
  exit 1
fi

# 1) Projet Ionic + Angular (standalone) + Capacitor
ionic start app tabs --type=angular-standalone --capacitor \
  --package-id=tn.supcom.walkwise --no-git --no-interactive

cd app

# 2) Dépendances WalkWise
npm install firebase @angular/fire leaflet
npm install -D @types/leaflet

# 3) Fichiers de base (config, Firebase, modèles)
mkdir -p src/app/core
cp /workspace/templates/core/*.ts src/app/core/

# 4) Branchement Firebase dans main.ts
if grep -q "provideIonicAngular()" src/main.ts && ! grep -q "provideWalkwiseFirebase" src/main.ts; then
  sed -i "s|provideIonicAngular(),|provideIonicAngular(),\n    ...provideWalkwiseFirebase(),|" src/main.ts
  sed -i "1i import { provideWalkwiseFirebase } from './app/core/firebase.providers';" src/main.ts
  echo "main.ts : provideWalkwiseFirebase() ajouté."
else
  echo "ATTENTION : main.ts n'a pas la forme attendue."
  echo "Ajoute manuellement ...provideWalkwiseFirebase() dans les providers de bootstrapApplication."
fi

# 5) Leaflet : feuille de style
if command -v node >/dev/null && [ -f angular.json ]; then
  node -e "
    const fs=require('fs'); const a=JSON.parse(fs.readFileSync('angular.json','utf8'));
    const p=Object.keys(a.projects)[0];
    const st=a.projects[p].architect.build.options.styles;
    const css='node_modules/leaflet/dist/leaflet.css';
    if(!st.includes(css)) st.push(css);
    fs.writeFileSync('angular.json', JSON.stringify(a,null,2));
    console.log('angular.json : leaflet.css ajouté.');
  "
fi

echo ""
echo "Terminé. Lance maintenant : docker compose up"
