// Plants one mistake at a time in the app or a service: the old and the new lint rules, the deleted packages' tests, the type check, and the tests of the code.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
const [, , list, oldTree, newTree, shard, out] = process.argv;
const [k, n] = shard.split('/').map(Number);
const all = (await import(path.resolve(list))).default;
const mine = all.filter((_, x) => x % n === k - 1);
const run = (cwd, cmd, args, ms = 900_000) => {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout: ms, maxBuffer: 1 << 28 });
  return { code: r.status, s: Math.round((Date.now() - t0) / 1000), o: `${r.stdout ?? ''}${r.stderr ?? ''}` };
};
const lint = (tree, file) => {
  const r = run(tree, 'node_modules/.bin/oxlint', ['-c', '.oxlintrc.json', '--format', 'json', file]);
  const d = JSON.parse(r.o.slice(r.o.indexOf('{'))).diagnostics;
  const by = {};
  for (const x of d) by[x.code] = (by[x.code] ?? 0) + 1;
  return by;
};
const rose = (a, b) => Object.keys(b).filter((c) => b[c] > (a[c] ?? 0));
const dirOf = (tree, m) => path.join(tree, m.file.split('/').slice(0, 2).join('/'));
const plain = stripVTControlCharacters;
const failing = (o) =>
  [...new Set([...plain(o).matchAll(/^\s*(?:FAIL|×|❯)\s+(.*(?:test|spec)\.tsx?.*)$/gm)].map((x) => x[1].trim()))].slice(0, 6);
const errors = (o) => [...o.matchAll(/^.*error TS\d+:.*$/gm)].map((x) => x[0].slice(0, 200)).slice(0, 4);
const rows = [];
const cleanTests = new Map();
for (const m of mine) {
  const row = { id: m.id, hurt: m.hurt, file: m.file, what: m.what };
  const was = {};
  const before = { old: lint(oldTree, m.file), new: lint(newTree, m.file) };
  const related = ['exec', 'vitest', 'related', '--run', path.relative(m.file.split('/').slice(0, 2).join('/'), m.file)];
  for (const [w, tree] of [
    ['old', oldTree],
    ['new', newTree],
  ]) {
    const f = path.join(tree, m.file);
    was[w] = fs.readFileSync(f, 'utf8');
    let s = was[w];
    for (const [a, b] of m.edits) {
      if (s.split(a).length !== 2) throw new Error(`${m.id}: ${a} is not there once`);
      s = s.replace(a, () => b);
    }
    fs.writeFileSync(f, s);
  }
  try {
    row.oldLint = rose(before.old, lint(oldTree, m.file));
    row.newLint = rose(before.new, lint(newTree, m.file));
    if (m.pkg === '@intafaced/svc-pay') {
      const a = run(path.join(oldTree, 'tooling/pay-sim'), 'pnpm', ['test:unit']);
      const b = run(path.join(oldTree, 'packages/sdk-ts'), 'pnpm', ['exec', 'vitest', 'run']);
      row.oldGone = { sim: a.code, kit: b.code, failing: [...failing(a.o), ...failing(b.o)] };
    }
    if (row.newLint.some((x) => x.startsWith('garden('))) {
      rows.push({ ...row, type: { code: null, errors: [] }, tests: { code: null, failing: [] } });
      fs.writeFileSync(out, JSON.stringify(rows, null, 1));
      console.log(m.id, 'lint', row.newLint.join());
      continue;
    }
    const t = run(newTree, 'pnpm', ['--filter', m.pkg, 'typecheck']);
    row.type = { code: t.code, s: t.s, errors: errors(t.o) };
    const v = run(dirOf(newTree, m), 'pnpm', related);
    if (v.code && !cleanTests.has(m.file)) {
      for (const [w, tree] of Object.entries({ old: oldTree, new: newTree })) fs.writeFileSync(path.join(tree, m.file), was[w]);
      const r = run(dirOf(newTree, m), 'pnpm', related);
      cleanTests.set(m.file, { code: r.code, s: r.s, failing: failing(r.o) });
    }
    row.clean = cleanTests.get(m.file) ?? { code: 0, failing: [] };
    row.tests = {
      code: v.code,
      s: v.s,
      failing: failing(v.o).filter((x) => !row.clean.failing.includes(x)),
      tail: v.code ? v.o.slice(-600) : '',
    };
  } finally {
    fs.writeFileSync(path.join(oldTree, m.file), was.old);
    fs.writeFileSync(path.join(newTree, m.file), was.new);
  }
  rows.push(row);
  fs.writeFileSync(out, JSON.stringify(rows, null, 1));
  console.log(JSON.stringify({ ...row, tests: { ...row.tests, tail: undefined } }));
}
