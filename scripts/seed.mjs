// Remplit Firestore avec les données de data/*.json (points d'eau et de repos, zones d'ombre, zones de pluie).
//
// Émulateur (développement) — l'émulateur doit tourner (docker compose up dev firebase) :
//   docker compose run --rm -w /workspace dev node scripts/seed.mjs
//
// Vrai projet Firebase (production) — avec la clé du compte de service (jamais dans Git) :
//   docker compose run --rm -w /workspace dev node scripts/seed.mjs --prod secrets/service-account.json
//
// Les documents gardent l'identifiant de data/*.json : relancer le script met à jour sans créer de doublons.
//
// --purge-exemples : supprime d'abord les données d'exemple (champ exemple: true ou identifiant « exemple-… »)
// encore présentes dans la base. Les documents ajoutés depuis l'app par l'admin ne sont pas touchés.
//   docker compose run --rm -w /workspace dev node scripts/seed.mjs --prod secrets/service-account.json --purge-exemples
import { access, readFile } from 'node:fs/promises';
import { createSign } from 'node:crypto';

const COLLECTIONS = {
  points_eau_repos: 'data/points_eau_repos.json',
  zones_ombre: 'data/zones_ombre.json',
  zones_pluie: 'data/zones_pluie.json', // flaques et boue par temps de pluie (relevé terrain)
};

const args = process.argv.slice(2);
const iProd = args.indexOf('--prod');
const prod = iProd >= 0;
const purger = args.includes('--purge-exemples');

function toValue(v) {
  if (v === null) return { nullValue: null };
  if (typeof v === 'string') return { stringValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  throw new Error('Type non géré : ' + JSON.stringify(v));
}

const b64url = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

/** Jeton d'accès Google à partir de la clé du compte de service (contourne les règles, comme un admin). */
async function jetonServiceAccount(sa) {
  const now = Math.floor(Date.now() / 1000);
  const corps = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  }))}`;
  const sig = createSign('RSA-SHA256').update(corps).sign(sa.private_key);
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${corps}.${b64url(sig)}`,
  });
  if (!r.ok) throw new Error(`Jeton refusé par Google (${r.status}) : ${await r.text()}`);
  return (await r.json()).access_token;
}

let BASE, AUTH;
if (prod) {
  const fichier = args[iProd + 1];
  if (!fichier) { console.error('Usage : node scripts/seed.mjs --prod <clé du compte de service .json>'); process.exit(1); }
  const sa = JSON.parse(await readFile(fichier, 'utf8'));
  if (!sa.client_email || !sa.private_key || !sa.project_id) { console.error('Ce fichier n’est pas une clé de compte de service.'); process.exit(1); }
  BASE = `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents`;
  AUTH = `Bearer ${await jetonServiceAccount(sa)}`;
  console.log(`Projet : ${sa.project_id} (vrai Firebase)`);
} else {
  const HOST = process.env.FIRESTORE_EMULATOR_HOST || 'firebase:8080';
  const PROJECT = process.env.FIREBASE_PROJECT || 'demo-walkwise';
  BASE = `http://${HOST}/v1/projects/${PROJECT}/databases/(default)/documents`;
  AUTH = 'Bearer owner'; // administrateur de l'émulateur : contourne les règles de sécurité
  console.log(`Projet : ${PROJECT} (émulateur ${HOST})`);
}

/** Données d'exemple restées dans la base : champ exemple à true ou identifiant « exemple-… ». */
async function purgerExemples(collection) {
  let token = '';
  let n = 0;
  do {
    const res = await fetch(`${BASE}/${collection}?pageSize=300${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`, {
      headers: { Authorization: AUTH },
    });
    if (!res.ok) { console.error(`ÉCHEC lecture ${collection} : ${res.status} ${await res.text()}`); process.exit(1); }
    const page = await res.json();
    for (const d of page.documents ?? []) {
      const id = d.name.split('/').pop();
      if (!(d.fields?.exemple?.booleanValue === true || id.startsWith('exemple-'))) continue;
      const del = await fetch(`${BASE}/${collection}/${id}`, { method: 'DELETE', headers: { Authorization: AUTH } });
      if (!del.ok) { console.error(`ÉCHEC suppression ${collection}/${id} : ${del.status}`); process.exit(1); }
      console.log(`supprimé  ${collection}/${id}`);
      n++;
    }
    token = page.nextPageToken ?? '';
  } while (token);
  return n;
}

if (purger) {
  let total = 0;
  for (const collection of Object.keys(COLLECTIONS)) total += await purgerExemples(collection);
  console.log(`${total} donnée(s) d'exemple supprimée(s).`);
}

for (const [collection, file] of Object.entries(COLLECTIONS)) {
  try { await access(file); } catch { console.log(`(pas de fichier ${file} : ${collection} ignorée)`); continue; }
  const docs = JSON.parse(await readFile(file, 'utf8'));
  for (const { id, ...data } of docs) {
    const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, toValue(v)]));
    const res = await fetch(`${BASE}/${collection}/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: AUTH },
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
