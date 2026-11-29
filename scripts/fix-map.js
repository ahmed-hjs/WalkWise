const fs = require('fs');
const dir = process.argv[2];
const ts = dir + '/carte.page.ts';
const scss = dir + '/carte.page.scss';

let s = fs.readFileSync(ts, 'utf8');
if (s.includes('fix-map')) { console.log('Déjà corrigé (ts).'); }
else {
  const a = "const { center, defaultZoom, radiusMeters } = WALKWISE.pilotZone;";
  const b = "Object.values(this.layers).forEach((l) => l.addTo(this.map));";
  if (!s.includes(a) || !s.includes(b)) { console.error('Motifs introuvables dans carte.page.ts'); process.exit(1); }
  s = s.replace(a, a + "\n    // fix-map : forcer la taille du conteneur avant que Leaflet ne lise son style\n    const el = this.mapEl.nativeElement;\n    el.style.position = 'absolute';\n    el.style.inset = '0';");
  s = s.replace(b, b + "\n\n    // Recalcule la taille de la carte quand son conteneur change de taille\n    new ResizeObserver(() => this.map?.invalidateSize()).observe(el);");
  fs.writeFileSync(ts, s);
  console.log('carte.page.ts corrigé.');
}

let c = fs.readFileSync(scss, 'utf8');
if (c.includes('fix-map')) { console.log('Déjà corrigé (scss).'); }
else {
  c += "\n// fix-map\n.map {\n  position: absolute !important;\n  inset: 0;\n  width: 100%;\n  height: 100%;\n}\n";
  fs.writeFileSync(scss, c);
  console.log('carte.page.scss corrigé.');
}
