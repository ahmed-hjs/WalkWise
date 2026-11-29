// Remplit l'émulateur Firestore avec les données de data/*.json
// Usage : docker compose run --rm -w /workspace dev node scripts/seed.mjs
// (l'émulateur doit tourner : docker compose up dev firebase)
import { readFile } from 'node:fs/promises';

const HOST = process.env.FIRESTORE_EMULATOR_HOST || 'firebase:8080';
const PROJECT = process.env.FIREBASE_PROJECT || 'demo-walkwise';
const BASE = `http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;

const COLLECTIONS = {
  points_eau_repos: 'data/points_eau_repos.json',
  zones_ombre: 'data/zones_ombre.json',
};

function toValue(v) {
  if (v === null) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  throw new Error('Type non géré : ' + JSON.stringify(v));
}

for (const [collection, file] of Object.entries(COLLECTIONS)) {
  const docs = JSON.parse(await readFile(file, 'utf8'));
  for (const { id, ...data } of docs) {
    const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, toValue(v)]));
    // "Bearer owner" = administrateur de l'émulateur : contourne les règles de sécurité
    const res = await fetch(`${BASE}/${collection}/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ fields }),
    });
    if (!res.ok) {
      console.error(`ÉCHEC ${collection}/${id} : ${res.status} ${await res.text()}`);
      process.exit(1);
    }
    console.log(`ok  ${collection}/${id}`);
  }
}
console.log('Terminé. Recharge la carte.');
