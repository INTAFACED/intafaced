// Temporary: every mistake must be found exactly once in the code (or say first). Never merged.
import { readFileSync, existsSync, readdirSync, writeFileSync } from 'node:fs';
const all = [];
for (const f of readdirSync('.pm').filter((f) => /^exam-.*\.mjs$/.test(f))) all.push(...(await import(`./${f}`)).default);
let bad = 0;
const ids = new Set();
for (const m of all) {
  if (ids.has(m.id)) {
    bad++;
    console.log(m.id, 'twice');
  }
  ids.add(m.id);
  if (!existsSync(m.file)) {
    bad++;
    console.log(m.id, 'no file', m.file);
    continue;
  }
  const n = readFileSync(m.file, 'utf8').split(m.find).length - 1;
  if (n !== 1 && !(n > 1 && m.first)) {
    bad++;
    console.log(m.id, m.file, 'found', n);
  }
  if (m.rust && !m.repl.includes('@@')) {
    bad++;
    console.log(m.id, 'no switch');
  }
}
writeFileSync('.pm/exam.json', JSON.stringify(all, null, 1));
const by = {};
for (const m of all) by[m.pr] = (by[m.pr] ?? 0) + 1;
console.log(all.length, 'mistakes', by, bad, 'bad');
process.exit(bad ? 1 : 0);
