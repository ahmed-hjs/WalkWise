// Étape 3 du dossier technique : extraire les bâtiments et les arbres d'OpenStreetMap
// et produire le fichier embarqué dans l'app (app/src/assets/ombre/batiments.json).
//
// Usage (dans Docker, depuis la racine du projet) :
//   1) Télécharger depuis Overpass puis extraire (une seule fois, ~1 min) :
//        docker compose run --rm -w /workspace dev node scripts/extraire-batiments.mjs --telecharger --email ton.email@supcom.tn
//   2) Ré-extraire à partir du fichier brut déjà téléchargé (sans réseau) :
//        docker compose run --rm -w /workspace dev node scripts/extraire-batiments.mjs
//
// Options :
//   --telecharger        interroge Overpass et enregistre data/osm/osm-brut.json
//   --email <adresse>    identifie l'app auprès d'Overpass (politique d'usage) ; obligatoire avec --telecharger
//   --centre <lat,lng>   centre de la zone (défaut : centre de la zone pilote, 36.8908,10.1833)
//   --rayon <m>          rayon de la boîte (défaut : 1800 = 1500 m de zone pilote + 300 m de marge)
//   --serveur <url>      point d'accès Overpass (défaut : https://overpass-api.de/api/interpreter)
//   --brut <fichier>     fichier brut (défaut : data/osm/osm-brut.json)
//   --sortie <fichier>   fichier produit (défaut : app/src/assets/ombre/batiments.json)
//   --overture <fichier> bâtiments Overture Maps (GeoJSON) à utiliser à la place de ceux d'OSM.
//                        Overture contient déjà les bâtiments OSM (avec leurs hauteurs) et y ajoute les empreintes
//                        détectées sur images satellite (Microsoft, Google) : il comble les quartiers non cartographiés.
//                        Les arbres viennent toujours d'OSM (fichier brut). Téléchargement, depuis la racine :
//   docker run --rm -v "$PWD":/w -w /w python:3.12-slim sh -c "pip install -q overturemaps && overturemaps download --bbox=10.1631,36.8745,10.2035,36.9071 -f geojson -t building -o data/osm/overture-batiments.geojson"
//
// Données : © contributeurs OpenStreetMap (ODbL) ; avec --overture : © Overture Maps Foundation (ODbL / CDLA).
// La mention doit rester visible dans l'app.

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';

// ---------- Arguments ----------
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : def;
};
const flag = (name) => args.includes(name);

const [cLat, cLng] = opt('--centre', '36.8908,10.1833').split(',').map(Number);
const rayon = Number(opt('--rayon', '1800'));
const serveur = opt('--serveur', 'https://overpass-api.de/api/interpreter');
const fichierBrut = opt('--brut', 'data/osm/osm-brut.json');
const fichierSortie = opt('--sortie', 'app/src/assets/ombre/batiments.json');
const email = opt('--email', '');
const fichierOverture = opt('--overture', '');

if (![cLat, cLng, rayon].every(Number.isFinite)) {
  console.error('Paramètres invalides : --centre attend "lat,lng" avec des points décimaux, --rayon un nombre de mètres.');
  process.exit(1);
}

// Hauteurs par défaut quand OSM ne donne ni height ni building:levels
const H_DEFAUT = 9;          // dossier technique : 9 m (environ 3 étages)
const H_PETIT = 3;           // abris, garages, kiosques, auvents
const H_MAISON = 7;          // maison individuelle
const PETITS = new Set(['garage', 'garages', 'shed', 'kiosk', 'carport', 'hut', 'roof', 'cabin', 'toilets', 'service', 'container']);
const MAISONS = new Set(['house', 'detached', 'semidetached_house', 'bungalow', 'terrace']);
const ARBRE_H = 6;           // hauteur d'arbre par défaut (m)
const ARBRE_R = 3;           // rayon de houppier par défaut (m) : diameter_crown 6 m
const PAS_ALIGNEMENT = 8;    // un arbre tous les 8 m le long d'un alignement (natural=tree_row)

// ---------- Boîte englobante (sud, ouest, nord, est) ----------
const dLat = rayon / 110540;
const dLng = rayon / (111320 * Math.cos((cLat * Math.PI) / 180));
const bbox = [cLat - dLat, cLng - dLng, cLat + dLat, cLng + dLng].map((v) => Math.round(v * 1e4) / 1e4);
const b = bbox.join(',');

// ---------- 1. Téléchargement (facultatif) ----------
if (flag('--telecharger')) {
  if (!email.includes('@')) {
    console.error('Indique ton email avec --email : Overpass demande d\'identifier l\'application (User-Agent).');
    process.exit(1);
  }
  const requete = `[out:json][timeout:120];
(
  way["building"](${b});
  relation["building"](${b});
  node["natural"="tree"](${b});
  way["natural"="tree_row"](${b});
);
out tags geom;`;
  console.log(`Overpass : boîte ${b} (rayon ${rayon} m)…`);
  const res = await fetch(serveur, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': `WalkWise-SupCom/1.0 (${email})`,
    },
    body: 'data=' + encodeURIComponent(requete),
  });
  if (!res.ok) {
    const txt = (await res.text()).slice(0, 300);
    console.error(`Overpass a répondu ${res.status}. ${res.status === 429 || res.status === 504 ? 'Serveur chargé : réessaie dans quelques minutes, ou passe --serveur https://overpass.kumi.systems/api/interpreter.' : ''}\n${txt}`);
    process.exit(1);
  }
  const brut = await res.text();
  mkdirSync(dirname(fichierBrut), { recursive: true });
  writeFileSync(fichierBrut, brut);
  console.log(`Brut enregistré : ${fichierBrut} (${(brut.length / 1024).toFixed(0)} Ko)`);
}

// ---------- 2. Extraction ----------
let osm = { elements: [] };
if (!existsSync(fichierBrut)) {
  if (!fichierOverture) {
    console.error(`Fichier ${fichierBrut} introuvable. Lance d'abord le script avec --telecharger --email ton.email@supcom.tn`);
    process.exit(1);
  }
  console.warn(`${fichierBrut} introuvable : aucun arbre OSM (les bâtiments viennent d'Overture).`);
} else {
  try {
    osm = JSON.parse(readFileSync(fichierBrut, 'utf8'));
  } catch {
    console.error(`${fichierBrut} n'est pas du JSON valide (réponse d'erreur d'Overpass ?). Relance le téléchargement.`);
    process.exit(1);
  }
  if (!Array.isArray(osm.elements)) {
    console.error(`${fichierBrut} ne contient pas de liste "elements" : ce n'est pas une réponse Overpass au format JSON.`);
    process.exit(1);
  }
}

/** Nombre décimal à partir d'un tag OSM ("12", "12 m", "12,5") ; null sinon. Les hauteurs en pieds sont converties. */
function nombre(v) {
  const s = String(v ?? '').trim();
  const n = parseFloat(s.replace(',', '.'));
  if (!Number.isFinite(n)) return null;
  return /ft|'/.test(s) ? n * 0.3048 : n;
}

/** Hauteur d'un bâtiment et sa provenance : h = tag height, n = étages × 3 m, d = valeur par défaut. */
function hauteur(t) {
  const h = nombre(t.height) ?? nombre(t['building:height']);
  if (h != null && h > 0 && h < 300) return { h, src: 'h' };
  const et = nombre(t['building:levels']);
  if (et != null && et > 0 && et < 100) {
    const toit = nombre(t['roof:levels']) ?? 0;
    return { h: (et + toit) * 3, src: 'n' };
  }
  if (PETITS.has(t.building)) return { h: H_PETIT, src: 'd' };
  if (MAISONS.has(t.building)) return { h: H_MAISON, src: 'd' };
  return { h: H_DEFAUT, src: 'd' };
}

const r6 = (x) => Math.round(x * 1e6) / 1e6;
const anneau = (geom) => geom.filter((g) => g && Number.isFinite(g.lat) && Number.isFinite(g.lon)).map((g) => [r6(g.lon), r6(g.lat)]);
const distM = (a, c) => {
  const kx = 111320 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot((c.lon - a.lon) * kx, (c.lat - a.lat) * 110540);
};

const bats = [];
const arbres = [];
const compte = { h: 0, n: 0, d: 0 };
const parSource = {};
let ignores = 0;

// ---------- Bâtiments Overture (facultatif) ----------
/** Lit un GeoJSON (FeatureCollection) ou un GeoJSON ligne par ligne (geojsonseq). */
function lireGeoJSON(fichier) {
  const txt = readFileSync(fichier, 'utf8').trim();
  if (txt.startsWith('{') && /"FeatureCollection"/.test(txt.slice(0, 200))) return JSON.parse(txt).features ?? [];
  return txt.split(/\r?\n/).filter((l) => l.trim().startsWith('{')).map((l) => JSON.parse(l.replace(/^\x1e/, '')));
}

/** Hauteur d'un bâtiment Overture : height, sinon num_floors × 3 m, sinon valeur par défaut selon class. */
function hauteurOverture(p) {
  const h = nombre(p.height);
  if (h != null && h > 0 && h < 300) return { h, src: 'h' };
  const et = nombre(p.num_floors);
  if (et != null && et > 0 && et < 100) return { h: et * 3, src: 'n' };
  return hauteur({ building: p.class ?? p.subtype ?? 'yes' });
}

/** Provenance principale d'un bâtiment Overture : OpenStreetMap, Microsoft, Google ou autre. */
function sourceOverture(p) {
  let src = p.sources;
  if (typeof src === 'string') { try { src = JSON.parse(src); } catch { src = []; } }
  const ds = (Array.isArray(src) ? src : []).map((x) => String(x?.dataset ?? '')).join(' ');
  if (/openstreetmap/i.test(ds)) return 'OpenStreetMap';
  if (/microsoft/i.test(ds)) return 'Microsoft (images satellite)';
  if (/google/i.test(ds)) return 'Google (images satellite)';
  return ds ? ds.split(' ')[0] : 'inconnue';
}

if (fichierOverture) {
  if (!existsSync(fichierOverture)) {
    console.error(`Fichier ${fichierOverture} introuvable. Télécharge-le d'abord (commande en tête de ce script).`);
    process.exit(1);
  }
  let feats;
  try {
    feats = lireGeoJSON(fichierOverture);
  } catch {
    console.error(`${fichierOverture} n'est pas un GeoJSON valide. Relance le téléchargement Overture.`);
    process.exit(1);
  }
  for (const f of feats) {
    const p = f.properties ?? {};
    const g = f.geometry;
    if (!g) { ignores++; continue; }
    const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
    // Tous les anneaux (extérieurs et cours intérieures) : chaque façade peut projeter une ombre
    const anneaux = polys.flat().map((ring) => ring.filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1])).map(([x, y]) => [r6(x), r6(y)])).filter((r) => r.length >= 3);
    if (!anneaux.length) { ignores++; continue; }
    const { h, src } = hauteurOverture(p);
    compte[src]++;
    const s = sourceOverture(p);
    parSource[s] = (parSource[s] ?? 0) + 1;
    for (const r of anneaux) bats.push({ h: Math.round(h * 10) / 10, s: src, r });
  }
}

for (const e of osm.elements) {
  const t = e.tags ?? {};
  // Avec Overture, les bâtiments OSM y sont déjà : on ne garde d'OSM que les arbres
  if (fichierOverture && t.building) continue;

  // Bâtiment simple
  if (e.type === 'way' && t.building && t.building !== 'no') {
    const r = anneau(e.geometry ?? []);
    if (r.length < 3) { ignores++; continue; }
    const { h, src } = hauteur(t);
    compte[src]++;
    bats.push({ h: Math.round(h * 10) / 10, s: src, r });
    continue;
  }

  // Bâtiment en multipolygone : seules les façades extérieures (membres "outer") projettent une ombre utile.
  // Le calcul ne teste que des segments de façade : des anneaux non fermés conviennent.
  if (e.type === 'relation' && t.building && t.building !== 'no') {
    const { h, src } = hauteur(t);
    let ok = false;
    for (const m of e.members ?? []) {
      if (m.type !== 'way' || (m.role && m.role !== 'outer')) continue;
      const r = anneau(m.geometry ?? []);
      if (r.length < 2) continue;
      bats.push({ h: Math.round(h * 10) / 10, s: src, r });
      ok = true;
    }
    if (ok) compte[src]++; else ignores++;
    continue;
  }

  // Arbre isolé
  if (e.type === 'node' && t.natural === 'tree') {
    const d = nombre(t.diameter_crown);
    const h = nombre(t.height);
    arbres.push({
      lat: r6(e.lat), lng: r6(e.lon),
      r: Math.round(((d != null && d > 0 && d < 40 ? d / 2 : ARBRE_R)) * 10) / 10,
      h: Math.round(((h != null && h > 0 && h < 60 ? h : ARBRE_H)) * 10) / 10,
    });
    continue;
  }

  // Alignement d'arbres : un arbre tous les 8 m le long de la ligne
  if (e.type === 'way' && t.natural === 'tree_row') {
    const g = (e.geometry ?? []).filter((p) => p && Number.isFinite(p.lat));
    const h = nombre(t.height);
    const hh = Math.round(((h != null && h > 0 && h < 60 ? h : ARBRE_H)) * 10) / 10;
    for (let i = 1; i < g.length; i++) {
      const n = Math.max(1, Math.round(distM(g[i - 1], g[i]) / PAS_ALIGNEMENT));
      for (let k = i === 1 ? 0 : 1; k <= n; k++) {
        arbres.push({
          lat: r6(g[i - 1].lat + ((g[i].lat - g[i - 1].lat) * k) / n),
          lng: r6(g[i - 1].lon + ((g[i].lon - g[i - 1].lon) * k) / n),
          r: ARBRE_R, h: hh,
        });
      }
    }
  }
}

const nBat = compte.h + compte.n + compte.d;
const pct = (x) => (nBat ? Math.round((100 * x) / nBat) : 0);
const sortie = {
  v: 1,
  genere: new Date().toISOString(),
  source: fichierOverture ? '© contributeurs OpenStreetMap, Overture Maps Foundation' : '© contributeurs OpenStreetMap (ODbL)',
  bbox,
  defauts: { batiment: H_DEFAUT, petit: H_PETIT, maison: H_MAISON, arbreH: ARBRE_H, arbreR: ARBRE_R },
  stats: { batiments: nBat, hauteurTag: compte.h, etages: compte.n, defaut: compte.d, arbres: arbres.length, sources: parSource },
  bats,
  arbres,
};
mkdirSync(dirname(fichierSortie), { recursive: true });
const json = JSON.stringify(sortie);
writeFileSync(fichierSortie, json);

// ---------- 3. Bilan (à noter dans le rapport) ----------
console.log('');
console.log(`Bâtiments : ${nBat}${ignores ? ` (${ignores} ignorés : géométrie incomplète)` : ''}${fichierOverture ? ' (Overture)' : ' (OpenStreetMap)'}`);
for (const [src, n] of Object.entries(parSource).sort((a, b) => b[1] - a[1])) {
  console.log(`  source ${src.padEnd(28)}: ${n} (${pct(n)} %)`);
}
console.log(`  hauteur donnée (height)      : ${compte.h} (${pct(compte.h)} %)`);
console.log(`  nombre d'étages (× 3 m)      : ${compte.n} (${pct(compte.n)} %)`);
console.log(`  hauteur par défaut           : ${compte.d} (${pct(compte.d)} %)`);
console.log(`  => hauteur réellement connue : ${pct(compte.h + compte.n)} %`);
console.log(`Arbres : ${arbres.length}`);
console.log(`Fichier : ${fichierSortie} (${(json.length / 1024).toFixed(0)} Ko)`);
if (!nBat) {
  console.warn('\nAttention : aucun bâtiment trouvé. Vérifie --centre (latitude d\'abord, ≈ 36.89) et --rayon.');
} else if (pct(compte.h + compte.n) < 30) {
  console.warn('\nPeu de hauteurs connues : la valeur par défaut s\'applique presque partout.');
  console.warn('Pour améliorer le calcul, ajoute building:levels sur les bâtiments du Technopôle dans openstreetmap.org, puis relance avec --telecharger.');
}
