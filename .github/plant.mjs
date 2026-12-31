// Puts one mistake on purpose into this throwaway copy, to see whether the tests find it.
import { readFileSync, writeFileSync } from 'node:fs';

const SRC = 'services/svc-savings/src/';
const PLANTS = {
  twice: ['fills.ts', /\n  if \(pays !== null && \(await wereFor\(app\.sql, outs, pays\)\)\) return 'again';/],
  paid: ['fills.ts', /\n  if \(needs === 0n && purse\.free >= 0n\) return [^\n]*/],
  soon: ['moves.ts', /(?<=const soon = free) \+ goingIn\(picture\)/],
  kept: ['spoken.ts', / OR EXISTS \(\s+SELECT 1 FROM fills o [\s\S]*?o\.came_at`\)\}\)\)/],
  level: ['db.ts', / OR EXISTS \(\s+SELECT 1 FROM plans later WHERE [^)]*\)/],
};
const [file, what] = PLANTS[process.argv[2]];
const text = readFileSync(SRC + file, 'utf8');
if (!what.test(text)) throw new Error(`${file}: not there`);
const without = text.replace(what, '');
// The amount as it was asked, whether it was paid or not.
writeFileSync(SRC + file, process.argv[2] === 'paid' ? without.replace(/const needs = [^\n]*/, 'const needs = need;') : without);
