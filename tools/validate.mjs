// Checks the CSV data against the design rules.
// Usage (from the search-and-go-rpg folder):  node tools/validate.mjs
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadDB, DB } from '../js/data.js';
import { validateData } from '../js/validate.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
await loadDB(p => readFile(path.join(root, p), 'utf8'));
const issues = validateData();

console.log(`Species: ${DB.species.size}, families: ${DB.families.size}, learnset rows: ${[...DB.families.values()].reduce((s, f) => s + f.learnset.length, 0)}`);
for (const fam of DB.families.values()) {
  const own = (fam.members.find(m => m.stage === 1) || fam.members[0]).type;
  const n = fam.learnset.filter(m => m.type === own && m.power > 0).length;
  console.log(`  ${fam.name.padEnd(10)} ${String(fam.learnset.length).padStart(2)} moves, ${Math.round(n / fam.learnset.length * 100)}% ${own}`);
}
if (DB.warnings.length) {
  console.log(`\nData warnings (${DB.warnings.length}):`);
  DB.warnings.forEach(w => console.log('  - ' + w));
}
if (issues.length) {
  console.log(`\nRule problems (${issues.length}):`);
  issues.forEach(w => console.log('  - ' + w));
}
if (!issues.length && !DB.warnings.length) console.log('\nAll checks passed.');
process.exit(issues.length || DB.warnings.length ? 1 : 0);
