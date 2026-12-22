// Crée (ou met à jour) un compte administrateur, par exemple le compte de démonstration partagé avec le jury.
// Le compte reçoit un email marqué « vérifié » et un document admins/{uid} : il voit le bouton 🎬 du mode démo
// et les outils d'administration. Relancer le script avec le même email remet le mot de passe à jour.
//
// Vrai projet Firebase (production), avec la clé du compte de service (jamais dans Git) :
//   docker compose run --rm -w /workspace dev node scripts/compte-admin.mjs --prod secrets/service-account.json admin@admin.com <mot de passe>
//
// Émulateur (développement) — l'émulateur doit tourner :
//   docker compose run --rm -w /workspace dev node scripts/compte-admin.mjs admin@admin.com <mot de passe>
//
// Supprimer le compte et ses droits (après l'évaluation) :
//   docker compose run --rm -w /workspace dev node scripts/compte-admin.mjs --prod secrets/service-account.json admin@admin.com --supprimer
//
// Firebase impose un mot de passe d'au moins 6 caractères.
import { readFile } from 'node:fs/promises';
import { createSign } from 'node:crypto';

const args = process.argv.slice(2);
const iProd = args.indexOf('--prod');
const prod = iProd >= 0;
const supprimer = args.includes('--supprimer');
const reste = args.filter((a, i) => !a.startsWith('--') && !(prod && i === iProd + 1));
const [email, motDePasse] = reste;

if (!email || !email.includes('@') || (!supprimer && !motDePasse)) {
  console.error('Usage : node scripts/compte-admin.mjs [--prod <clé du compte de service .json>] <email> <mot de passe>');
  console.error('        node scripts/compte-admin.mjs [--prod <clé .json>] <email> --supprimer');
  process.exit(1);
}
if (!supprimer && motDePasse.length < 6) {
  console.error('Mot de passe trop court : Firebase exige au moins 6 caractères.');
  process.exit(1);
}

const b64url = (b) => Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

/** Jeton d'accès Google (Authentication + Firestore) à partir de la clé du compte de service. */
async function jetonServiceAccount(sa) {
  const now = Math.floor(Date.now() / 1000);
  const corps = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/cloud-platform',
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

let PROJET, AUTH_BASE, FS_BASE, AUTH;
if (prod) {
  const fichier = args[iProd + 1];
  const sa = JSON.parse(await readFile(fichier, 'utf8'));
  if (!sa.client_email || !sa.private_key || !sa.project_id) { console.error('Ce fichier n’est pas une clé de compte de service.'); process.exit(1); }
  PROJET = sa.project_id;
  AUTH_BASE = `https://identitytoolkit.googleapis.com/v1/projects/${PROJET}`;
  FS_BASE = `https://firestore.googleapis.com/v1/projects/${PROJET}/databases/(default)/documents`;
  AUTH = `Bearer ${await jetonServiceAccount(sa)}`;
  console.log(`Projet : ${PROJET} (vrai Firebase)`);
} else {
  PROJET = process.env.FIREBASE_PROJECT || 'demo-walkwise';
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST || 'firebase:9099';
  const fsHost = process.env.FIRESTORE_EMULATOR_HOST || 'firebase:8080';
  AUTH_BASE = `http://${authHost}/identitytoolkit.googleapis.com/v1/projects/${PROJET}`;
  FS_BASE = `http://${fsHost}/v1/projects/${PROJET}/databases/(default)/documents`;
  AUTH = 'Bearer owner';
  console.log(`Projet : ${PROJET} (émulateurs ${authHost}, ${fsHost})`);
}

async function appel(url, body, method = 'POST') {
  const r = await fetch(url, {
    method,
    headers: { Authorization: AUTH, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const texte = await r.text();
  let json = {};
  try { json = texte ? JSON.parse(texte) : {}; } catch { /* réponse vide */ }
  return { ok: r.ok, status: r.status, json, texte };
}

async function chercherUid(adresse) {
  const r = await appel(`${AUTH_BASE}/accounts:lookup`, { email: [adresse] });
  if (!r.ok) throw new Error(`Recherche du compte impossible (${r.status}) : ${r.texte}`);
  return r.json.users?.[0]?.localId || null;
}

const adresse = email.trim().toLowerCase();
let uid = await chercherUid(adresse);

if (supprimer) {
  if (!uid) { console.log(`Aucun compte ${adresse}.`); process.exit(0); }
  await appel(`${FS_BASE}/admins/${uid}`, null, 'DELETE');
  const r = await appel(`${AUTH_BASE}/accounts:delete`, { localId: uid });
  if (!r.ok) { console.error(`ÉCHEC suppression du compte (${r.status}) : ${r.texte}`); process.exit(1); }
  console.log(`Compte ${adresse} supprimé, droits d’administrateur retirés.`);
  process.exit(0);
}

if (uid) {
  const r = await appel(`${AUTH_BASE}/accounts:update`, { localId: uid, password: motDePasse, emailVerified: true, disableUser: false });
  if (!r.ok) { console.error(`ÉCHEC mise à jour du compte (${r.status}) : ${r.texte}`); process.exit(1); }
  console.log(`Compte existant mis à jour : ${adresse}`);
} else {
  const r = await appel(`${AUTH_BASE}/accounts`, { email: adresse, password: motDePasse, emailVerified: true, displayName: 'Admin démo' });
  if (!r.ok) { console.error(`ÉCHEC création du compte (${r.status}) : ${r.texte}`); process.exit(1); }
  uid = r.json.localId;
  console.log(`Compte créé : ${adresse}`);
}

const doc = await appel(`${FS_BASE}/admins/${uid}`, {
  fields: {
    email: { stringValue: adresse },
    role: { stringValue: 'admin' },
    note: { stringValue: 'Compte administrateur de démonstration (créé par scripts/compte-admin.mjs)' },
    createdAt: { timestampValue: new Date().toISOString() },
  },
}, 'PATCH');
if (!doc.ok) { console.error(`ÉCHEC écriture de admins/${uid} (${doc.status}) : ${doc.texte}`); process.exit(1); }
console.log(`admins/${uid} écrit : ce compte est administrateur (bouton 🎬 du mode démo compris).`);
