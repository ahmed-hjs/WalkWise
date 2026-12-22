// Tests du serveur de vérification (node --test). Firestore et Gemini sont simulés.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import worker, { verifierMeta, verifierJeton, config, versFirestore, jourTunis } from '../src/index.js';

const ENV = {
  PROJECT_ID: 'demo-walkwise', EMULATEUR: '1', FIRESTORE_EMULATOR_HOST: 'fs:8080', GEMINI_API_KEY: 'k', LIMITE_JOUR: '5',
  IA_PAUSE_MS: '0', IA_DELAI_MS: '200',
};
const cfg = config(ENV);
const LIEU = { lat: 36.8908, lng: 10.1833 };
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jeton = (uid = 'u1', extra = {}) =>
  `${b64u({ alg: 'none', typ: 'JWT' })}.${b64u({
    aud: 'demo-walkwise', iss: 'https://securetoken.google.com/demo-walkwise', sub: uid, email: 'a@b.tn',
    exp: Math.floor(Date.now() / 1000) + 3600, ...extra,
  })}.`;
const photo = 'data:image/jpeg;base64,' + 'A'.repeat(200);
const demande = (over = {}) => ({
  type: 'inondation', ...LIEU, photo,
  exif: { date: new Date(Date.now() - 60_000).toISOString(), lat: LIEU.lat + 0.0003, lng: LIEU.lng },
  appareil: { lat: LIEU.lat, lng: LIEU.lng, acc: 10, t: new Date().toISOString() },
  ...over,
});

// ---------- Simulation de Firestore (émulateur REST) et de Gemini ----------
// pannes : file de réponses forcées pour les prochains appels à Gemini (429, 500, 404, 'silence' = ne répond jamais)
let docs, commits, verdicts, geminiEnPanne, pannes, appelsGemini;
beforeEach(() => { docs = {}; commits = []; verdicts = []; geminiEnPanne = false; pannes = []; appelsGemini = 0; });
const ROOT = 'projects/demo-walkwise/databases/(default)/documents/';
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.includes('generativelanguage')) {
    appelsGemini++;
    const p = pannes.shift();
    if (p === 'silence') {
      return new Promise((_, rej) => init.signal?.addEventListener('abort', () => rej(new DOMException('abandon', 'AbortError'))));
    }
    if (p) return new Response('panne', { status: p });
    if (geminiEnPanne) return new Response('quota', { status: 429 });
    const v = verdicts.shift() ?? { verdict: 'conforme', raison: 'On voit de l’eau sur le trottoir.' };
    const body = JSON.parse(init.body);
    assert.equal(body.contents[0].parts[1].inlineData.mimeType, 'image/jpeg');
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(v) }] } }] });
  }
  if (url.startsWith('http://fs:8080/v1/')) {
    assert.equal(init.headers.Authorization, 'Bearer owner');
    if (url.endsWith(':commit')) {
      const { writes } = JSON.parse(init.body);
      commits.push(writes);
      for (const w of writes) {
        if (w.update) docs[w.update.name.replace(ROOT, '')] = w.update.fields;
        if (w.delete) delete docs[w.delete.replace(ROOT, '')];
      }
      return Response.json({});
    }
    const chemin = url.split(ROOT)[1];
    return docs[chemin] ? Response.json({ fields: docs[chemin] }) : new Response('', { status: 404 });
  }
  throw new Error('fetch inattendu ' + url);
};
const appel = async (body, tok = jeton()) => {
  const r = await worker.fetch(new Request('http://x/signalements', {
    method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }), ENV);
  return { status: r.status, ...(await r.json()) };
};

// ---------- Métadonnées ----------
test('métadonnées : photo récente prise sur place (GPS de la photo)', () => {
  const m = verifierMeta(demande(), Date.now(), cfg);
  assert.equal(m.ok, true);
  assert.equal(m.source, 'exif');
  assert.ok(m.distance > 20 && m.distance < 50);
});
test('métadonnées : sans date de prise de vue (capture d’écran, image téléchargée) -> refus', () => {
  const m = verifierMeta(demande({ exif: {} }), Date.now(), cfg);
  assert.equal(m.ok, false);
  assert.match(m.raison, /date de prise de vue/);
});
test('métadonnées : photo trop ancienne -> refus', () => {
  const m = verifierMeta(demande({ exif: { date: new Date(Date.now() - 3 * 3600_000).toISOString() } }), Date.now(), cfg);
  assert.equal(m.ok, false);
  assert.match(m.raison, /il y a 180 min/);
});
test('métadonnées : photo prise loin du lieu signalé -> refus', () => {
  const m = verifierMeta(demande({ exif: { date: new Date().toISOString(), lat: LIEU.lat + 0.01, lng: LIEU.lng } }), Date.now(), cfg);
  assert.equal(m.ok, false);
  assert.match(m.raison, /environ 1\d{3} m/);
});
test('métadonnées : sans GPS dans la photo, position du téléphone à la prise', () => {
  const m = verifierMeta(demande({ exif: { date: new Date().toISOString() } }), Date.now(), cfg);
  assert.equal(m.ok, true);
  assert.equal(m.source, 'appareil');
});
test('métadonnées : position du téléphone relevée à un autre moment -> refus', () => {
  const m = verifierMeta(demande({
    exif: { date: new Date().toISOString() },
    appareil: { lat: LIEU.lat, lng: LIEU.lng, acc: 5, t: new Date(Date.now() - 20 * 60_000).toISOString() },
  }), Date.now(), cfg);
  assert.equal(m.ok, false);
});

// ---------- Jeton ----------
test('jeton émulateur accepté, mauvais projet refusé', async () => {
  assert.deepEqual(await verifierJeton(jeton('abc'), cfg), { uid: 'abc', email: 'a@b.tn', emailVerifie: false });
  assert.equal(await verifierJeton(jeton('abc', { aud: 'autre' }), cfg), null);
  // Hors émulateur, un jeton non signé est refusé
  assert.equal(await verifierJeton(jeton('abc'), { ...cfg, emulateur: false }), null);
});

// ---------- Parcours complets ----------
test('conforme : publié, avec notification admin et quota', async () => {
  const r = await appel(demande());
  assert.equal(r.statut, 'publie');
  assert.equal(r.restant, 4);
  const noms = commits[0].map((w) => w.update.name.replace(ROOT, ''));
  assert.deepEqual(noms, [`signalements/${r.id}`, `signalements/${r.id}/photos/main`, `notifications_admin/${r.id}`, 'quotas/u1']);
  assert.equal(docs[`signalements/${r.id}`].verif.mapValue.fields.statut.stringValue, 'conforme');
  assert.equal(docs[`notifications_admin/${r.id}`].vue.booleanValue, false);
  assert.equal(docs['quotas/u1'].jour.stringValue, jourTunis(Date.now()));
});
test('non conforme : refusé, rien n’est écrit', async () => {
  verdicts.push({ verdict: 'non_conforme', raison: 'Capture d’écran.' });
  const r = await appel(demande());
  assert.equal(r.statut, 'refuse');
  assert.equal(r.raison, 'Capture d’écran.');
  assert.equal(commits.length, 0);
});
test('incertain : nouvelle photo demandée, puis publié à la 2e hésitation', async () => {
  verdicts.push({ verdict: 'incertain', raison: 'Trop sombre.' }, { verdict: 'incertain', raison: 'Toujours flou.' });
  const r1 = await appel(demande());
  assert.equal(r1.statut, 'reprendre');
  assert.ok(docs['verif_tentatives/u1']);
  const r2 = await appel(demande());
  assert.equal(r2.statut, 'publie');
  assert.equal(r2.verif.statut, 'incertain');
  assert.equal(docs['verif_tentatives/u1'], undefined);
});
test('limite par jour atteinte', async () => {
  docs['quotas/u1'] = versFirestore({ jour: jourTunis(Date.now()), n: 5 });
  const r = await appel(demande());
  assert.equal(r.statut, 'limite');
});
test('le compteur repart à zéro le lendemain', async () => {
  docs['quotas/u1'] = versFirestore({ jour: '2000-01-01', n: 5 });
  const r = await appel(demande());
  assert.equal(r.statut, 'publie');
});
test('Gemini indisponible : publié « non vérifié » (l’admin est notifié)', async () => {
  geminiEnPanne = true;
  const r = await appel(demande());
  assert.equal(r.statut, 'publie');
  assert.equal(r.verif.statut, 'non_verifie');
  assert.equal(r.verif.ia, 'indisponible');
  assert.equal(appelsGemini, 2, 'un nouvel essai après la première panne');
  const notif = Object.entries(docs).find(([k]) => k.startsWith('notifications_admin/'))[1];
  assert.equal(notif.iaIndisponible.booleanValue, true);
});
test('panne passagère (503) puis réponse : nouvel essai, signalement vérifié normalement', async () => {
  pannes = [503];
  const r = await appel(demande());
  assert.equal(appelsGemini, 2);
  assert.equal(r.verif.statut, 'conforme');
  assert.equal(r.verif.ia, undefined);
});
test('erreur définitive (404, modèle retiré) : pas de nouvel essai, publié non vérifié', async () => {
  pannes = [404];
  const r = await appel(demande());
  assert.equal(appelsGemini, 1);
  assert.equal(r.verif.statut, 'non_verifie');
});
test('Gemini muet : abandon après le délai, nouvel essai, puis publié non vérifié', async () => {
  pannes = ['silence', 'silence'];
  const t0 = Date.now();
  const r = await appel(demande());
  assert.equal(appelsGemini, 2);
  assert.equal(r.verif.statut, 'non_verifie');
  assert.ok(Date.now() - t0 < 2000, 'l’utilisateur n’attend pas indéfiniment');
});
test('SI_IA_INDISPONIBLE = refuser : refusé, rien n’est écrit, quota intact', async () => {
  geminiEnPanne = true;
  const r = await (async () => {
    const res = await worker.fetch(new Request('http://x/signalements', {
      method: 'POST', headers: { Authorization: `Bearer ${jeton()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(demande()),
    }), { ...ENV, SI_IA_INDISPONIBLE: 'refuser' });
    return res.json();
  })();
  assert.equal(r.statut, 'refuse');
  assert.equal(r.etape, 'ia_indisponible');
  assert.equal(commits.length, 0);
});
test('métadonnées refusées : l’IA n’est pas appelée', async () => {
  geminiEnPanne = true; // ferait publier si l'IA était appelée
  const r = await appel(demande({ exif: {} }));
  assert.equal(r.statut, 'refuse');
  assert.equal(commits.length, 0);
});
test('sans connexion : 401 ; sans photo : 400', async () => {
  assert.equal((await appel(demande(), 'x')).status, 401);
  assert.equal((await appel(demande({ photo: null }))).status, 400);
});

test('jeton signé RS256 (vrai projet) : signature vérifiée avec les clés publiques Google', async () => {
  const { privateKey, publicKey } = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'],
  );
  const jwk = { ...(await crypto.subtle.exportKey('jwk', publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  const prod = { ...cfg, emulateur: false, projectId: 'walkwise-prod' };
  const corps = `${b64u({ alg: 'RS256', kid: 'k1' })}.${b64u({
    aud: 'walkwise-prod', iss: 'https://securetoken.google.com/walkwise-prod', sub: 'u9', exp: Math.floor(Date.now() / 1000) + 600,
  })}`;
  const sig = Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', privateKey, new TextEncoder().encode(corps))).toString('base64url');
  const avant = globalThis.fetch;
  globalThis.fetch = async (u) => (String(u).includes('securetoken') ? Response.json({ keys: [jwk] }) : avant(u));
  try {
    assert.equal((await verifierJeton(`${corps}.${sig}`, prod))?.uid, 'u9');
    const falsifie = `${corps}.${sig.slice(0, -4)}AAAA`;
    assert.equal(await verifierJeton(falsifie, prod), null);
  } finally {
    globalThis.fetch = avant;
  }
});

// ---------- Mode démo (administrateurs) ----------
test('mode démo : un admin (document admins/{uid}) publie sans IA ni métadonnées, pour 1 h, hors quota', async () => {
  docs['admins/u1'] = { role: { stringValue: 'admin' } };
  const r = await appel(demande({ demo: true, exif: {}, appareil: {} }));
  assert.equal(r.status, 200);
  assert.equal(r.statut, 'publie');
  assert.equal(r.verif.statut, 'demo');
  assert.equal(appelsGemini, 0);
  const s = docs[`signalements/${r.id}`];
  assert.equal(s.demo.booleanValue, true);
  const duree = Date.parse(s.expiresAt.timestampValue) - Date.parse(s.createdAt.timestampValue);
  assert.equal(duree, 60 * 60_000);
  assert.equal(docs['quotas/u1'], undefined);
  assert.equal(docs[`notifications_admin/${r.id}`], undefined);
});
test('mode démo : refusé à un utilisateur qui n’est pas administrateur', async () => {
  const r = await appel(demande({ demo: true }));
  assert.equal(r.status, 403);
  assert.equal(r.statut, 'refuse');
  assert.equal(commits.length, 0);
  assert.equal(appelsGemini, 0);
});
test('mode démo : admin par email seulement si l’email est vérifié', async () => {
  const nonVerifie = await appel(demande({ demo: true }), jeton('u2', { email: 'ahmed.hajsaid@supcom.tn' }));
  assert.equal(nonVerifie.status, 403);
  const verifie = await appel(demande({ demo: true }), jeton('u2', { email: 'ahmed.hajsaid@supcom.tn', email_verified: true }));
  assert.equal(verifie.statut, 'publie');
});
