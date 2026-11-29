#!/usr/bin/env bash
# Exécuté DANS le conteneur :
#   docker compose run --rm -w /workspace dev bash scripts/step4.sh
set -euo pipefail
cd /workspace/app
T=/workspace/templates/step4

test -f src/main.ts || { echo "Projet introuvable dans /workspace/app"; exit 1; }

npm install @capacitor/geolocation

# Remplace les onglets du modèle Ionic par Carte / Signalement / Météo / Profil
rm -rf src/app/tab1 src/app/tab2 src/app/tab3 src/app/explore-container
cp -R "$T/app/"* src/app/
cp "$T/core/models.ts" src/app/core/models.ts
mkdir -p src/theme
cp "$T/theme/walkwise.scss" src/theme/

# Styles globaux : Leaflet + palette WalkWise
node -e "
const fs=require('fs'); const a=JSON.parse(fs.readFileSync('angular.json','utf8'));
const p=Object.keys(a.projects)[0];
const st=a.projects[p].architect.build.options.styles;
for (const f of ['node_modules/leaflet/dist/leaflet.css','src/theme/walkwise.scss']) if(!st.includes(f)) st.push(f);
fs.writeFileSync('angular.json', JSON.stringify(a,null,2));
console.log('angular.json : styles OK');
"

echo ""
echo "Étape 4 installée. Relance : docker compose up dev firebase"
echo "Puis, dans un 2e terminal : docker compose run --rm -w /workspace dev node scripts/seed.mjs"
