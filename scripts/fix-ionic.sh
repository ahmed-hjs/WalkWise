#!/usr/bin/env bash
cd /workspace/app

state() {
  echo "--- package.json ---"
  grep -n '"@ionic/angular"\|"ionicons"\|"@angular/core"\|"@angular/fire"' package.json
  echo "--- installé ---"
  node -e "
    const fs=require('fs');
    for (const n of ['@ionic/angular','@ionic/core','ionicons','@angular/core']) {
      try { console.log(n, JSON.parse(fs.readFileSync('node_modules/'+n+'/package.json','utf8')).version); }
      catch(e) { console.log(n, 'ABSENT'); }
    }"
  echo "--- standalone ---"
  ls node_modules/@ionic/angular/standalone 2>&1 | head -8
}

echo "===== AVANT ====="
state

echo "===== RÉINSTALLATION ====="
rm -rf node_modules/@ionic node_modules/ionicons
npm install @ionic/angular ionicons || npm install --legacy-peer-deps @ionic/angular ionicons

echo "===== APRÈS ====="
state
