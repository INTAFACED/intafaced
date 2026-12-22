import fs from 'node:fs';
import path from 'node:path';
const [, , list, ...trees] = process.argv;
const ms = (await import(path.resolve(list))).default;
let bad = 0;
const ids = new Set();
for (const m of ms) {
  if (ids.has(m.id)) {
    console.log('dup', m.id);
    bad++;
  }
  ids.add(m.id);
  for (const t of trees) {
    let s;
    try {
      s = fs.readFileSync(path.join(t, m.file), 'utf8');
    } catch {
      console.log(m.id, t, 'no file', m.file);
      bad++;
      continue;
    }
    for (const [a, b] of m.edits) {
      const n = s.split(a).length - 1;
      if (n !== 1) {
        console.log(m.id, path.basename(t), 'found', n, JSON.stringify(a.slice(0, 90)));
        bad++;
      } else s = s.replace(a, () => b);
    }
  }
}
console.log(ms.length, 'mistakes,', bad, 'problems');
