// Prepara una nueva versión de Rocket.
//
//   npm run release -- patch     0.1.0 -> 0.1.1  (correcciones)
//   npm run release -- minor     0.1.0 -> 0.2.0  (funciones nuevas)
//   npm run release -- major     0.1.0 -> 1.0.0  (cambios grandes)
//   npm run release -- 0.3.0     versión exacta
//
// Actualiza package.json, Cargo.toml, Cargo.lock y CHANGELOG.md,
// crea el commit "release: vX.Y.Z" y la etiqueta vX.Y.Z.
// Después solo falta:  git push --follow-tags

import { readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const write = (p, s) => writeFileSync(new URL(p, root), s);
const sh = (cmd) => execSync(cmd, { cwd: root, stdio: 'pipe' }).toString().trim();
const fail = (msg) => { console.error('\n  ✖ ' + msg + '\n'); process.exit(1); };

const arg = process.argv[2];
if (!arg) fail('indica patch, minor, major o una versión (ej: npm run release -- minor)');

const pkg = JSON.parse(read('package.json'));
const [ma, mi, pa] = pkg.version.split('.').map(Number);
let next;
if (arg === 'patch') next = `${ma}.${mi}.${pa + 1}`;
else if (arg === 'minor') next = `${ma}.${mi + 1}.0`;
else if (arg === 'major') next = `${ma + 1}.0.0`;
else if (/^\d+\.\d+\.\d+$/.test(arg.replace(/^v/, ''))) next = arg.replace(/^v/, '');
else fail(`no entiendo «${arg}»`);

let dirty = '', tagExists = '';
try {
  dirty = sh('git status --porcelain');
  tagExists = sh(`git tag -l v${next}`);
} catch {
  fail('no se pudo usar git; ¿está instalado?');
}
if (dirty) fail('hay cambios sin guardar en git; haz commit primero');
if (tagExists) fail(`la etiqueta v${next} ya existe`);

// CHANGELOG
const changelog = read('CHANGELOG.md');
const marker = '## [Sin publicar]';
const i = changelog.indexOf(marker);
if (i < 0) fail('CHANGELOG.md no tiene la sección "## [Sin publicar]"');
const after = changelog.slice(i + marker.length);
const nextSection = after.search(/\n## \[/);
const pending = (nextSection < 0 ? after : after.slice(0, nextSection)).trim();
if (!pending) fail('escribe en CHANGELOG.md, bajo "## [Sin publicar]", qué cambió en esta versión');
const today = new Date().toISOString().slice(0, 10);
write('CHANGELOG.md', changelog.slice(0, i) + `${marker}\n\n## [${next}] - ${today}` + after);

// package.json
pkg.version = next;
write('package.json', JSON.stringify(pkg, null, 2) + '\n');

// package-lock.json
try {
  const lock = JSON.parse(read('package-lock.json'));
  lock.version = next;
  if (lock.packages && lock.packages['']) lock.packages[''].version = next;
  write('package-lock.json', JSON.stringify(lock, null, 2) + '\n');
} catch {}

// Cargo.toml (solo la versión del paquete)
const cargo = read('src-tauri/Cargo.toml');
write('src-tauri/Cargo.toml', cargo.replace(/(\[package\][\s\S]*?\nversion = ")[^"]+(")/, `$1${next}$2`));

// Cargo.lock
try {
  const lock = read('src-tauri/Cargo.lock');
  write('src-tauri/Cargo.lock', lock.replace(/(\[\[package\]\]\nname = "rocket"\nversion = ")[^"]+(")/, `$1${next}$2`));
} catch {}

sh('git add -A');
sh(`git commit -m "release: v${next}"`);
sh(`git tag -a v${next} -m "Rocket v${next}"`);

console.log(`\n  🚀 Rocket ${pkg.version} listo.\n\n  Para publicarlo:\n\n      git push --follow-tags\n\n  GitHub Actions compilará el instalador y creará el release v${next}.\n`);
