#!/usr/bin/env bash
set -euo pipefail
cd /workspace/app

npm install "firebase@^12.18.0" "@angular/fire@next" leaflet
npm install -D @types/leaflet

mkdir -p src/app/core
cp /workspace/templates/core/*.ts src/app/core/

if ! grep -q provideWalkwiseFirebase src/main.ts; then
  if grep -q "provideIonicAngular()" src/main.ts; then
    sed -i "s|provideIonicAngular(),|provideIonicAngular(),\n    ...provideWalkwiseFirebase(),|" src/main.ts
    sed -i "1i import { provideWalkwiseFirebase } from './app/core/firebase.providers';" src/main.ts
    echo "main.ts : Firebase branché."
  else
    echo "ATTENTION : main.ts a une forme inattendue, envoie-le-moi."
  fi
fi

cd /workspace
bash scripts/step4.sh
