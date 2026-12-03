// Imprime las notas de una versión tomadas de CHANGELOG.md.
// Uso: node scripts/changelog-notes.mjs 0.2.0
import { readFileSync } from 'node:fs';

const version = (process.argv[2] || '').replace(/^v/, '');
const text = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
const lines = text.split(/\r?\n/);
const start = lines.findIndex((l) => l.startsWith(`## [${version}]`));
if (start < 0) {
  console.log(`Rocket ${version}`);
  process.exit(0);
}
const out = [];
for (let i = start + 1; i < lines.length; i++) {
  if (lines[i].startsWith('## [')) break;
  out.push(lines[i]);
}
console.log(out.join('\n').trim() || `Rocket ${version}`);
