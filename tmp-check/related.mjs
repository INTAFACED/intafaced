// For each file: the tooling tests that load it (through imports) or name it in their text.
import fs from 'node:fs';
import path from 'node:path';
export function related(tree, files) {
  const all = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', 'dist'].includes(e.name)) continue;
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else if (/\.(mjs|js|ts|json)$/.test(e.name)) all.push(f);
    }
  };
  for (const d of ['tooling', 'apps/customer/tests', 'apps/customer/deployment', '.claude'])
    if (fs.existsSync(path.join(tree, d))) walk(path.join(tree, d));
  const text = new Map(all.filter((f) => /\.(mjs|js|ts)$/.test(f)).map((f) => [f, fs.readFileSync(f, 'utf8')]));
  const deps = new Map();
  for (const [f, s] of text) {
    const d = new Set();
    for (const m of s.matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)) d.add(path.resolve(path.dirname(f), m[1]));
    deps.set(f, d);
  }
  const out = {};
  for (const want of files) {
    const target = path.join(tree, want);
    const base = path.basename(want);
    const tests = [];
    for (const [f, s] of text) {
      if (!f.endsWith('.test.mjs')) continue;
      const seen = new Set();
      const st = [f];
      let hit = false;
      while (st.length && !hit) {
        const x = st.pop();
        if (x === target) {
          hit = true;
          break;
        }
        if (seen.has(x)) continue;
        seen.add(x);
        for (const y of deps.get(x) ?? []) st.push(y);
      }
      if (hit || s.includes(base)) tests.push(path.relative(tree, f));
    }
    out[want] = tests.sort();
  }
  return out;
}
if (process.argv[1].endsWith('related.mjs')) {
  const ms = (await import(path.resolve(process.argv[2]))).default;
  const files = [...new Set(ms.map((m) => m.file))];
  for (const t of process.argv.slice(3)) {
    const r = related(t, files);
    for (const [k, v] of Object.entries(r))
      console.log(path.basename(t), k, v.length, v.map((x) => path.basename(x, '.test.mjs')).join(' '));
  }
}
