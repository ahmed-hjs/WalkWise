#!/usr/bin/env bash
set -uo pipefail
cd /workspace/app

echo "--- avant ---"
grep -n '"@ionic\|"ionicons\|"@angular/fire\|"firebase"\|"leaflet' package.json || true
ls node_modules/@ionic 2>&1 || true

npm install
test -d node_modules/@ionic/angular || npm install @ionic/angular

echo "--- après ---"
ls node_modules/@ionic
test -d node_modules/@ionic/angular/standalone && echo "@ionic/angular/standalone : OK"

# Correction du typage dans carte.page.ts (app + modèle)
for f in src/app/pages/carte/carte.page.ts /workspace/templates/step4/app/pages/carte/carte.page.ts; do
  sed -i 's/const lines = \[info.label\];/const lines: string[] = [info.label];/' "$f"
  grep -n "const lines" "$f"
done
