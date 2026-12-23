// Plants one mistake at a time and says which test of the service notices; a failure counts only if the same file passes without it.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import all from './mistakes.mjs';
const [, , shard, out] = process.argv;
const root = process.cwd();
const dirOf = (pkg) => (pkg === 'customer' ? 'apps/customer' : pkg === 'contracts' ? 'packages/contracts' : `services/${pkg}`);
const apply = (m) => {
  const f = path.join(root, m.file);
  const was = fs.readFileSync(f, 'utf8');
  let s = was;
  for (const [a, b] of m.edits) {
    const n = s.split(a).length - 1;
    if (n !== 1) throw new Error(`${m.id}: found ${n} times: ${a.slice(0, 80)}`);
    s = s.replace(a, () => b);
  }
  return { f, was, s };
};
if (shard === 'check') {
  let bad = 0;
  for (const m of all) try { apply(m); } catch (e) { bad++; console.log(e.message); }
  console.log(all.length, 'mistakes,', bad, 'problems');
  process.exit(bad ? 1 : 0);
}
const [k, n] = shard.split('/').map(Number);
const vitest = (pkg, args) => {
  const json = path.join(process.env.RUNNER_TEMP, 'vitest.json');
  fs.rmSync(json, { force: true });
  const t0 = Date.now();
  const r = spawnSync('pnpm', ['exec', 'vitest', ...args, '--reporter=json', `--outputFile=${json}`], { cwd: path.join(root, dirOf(pkg)), encoding: 'utf8', timeout: 900_000, maxBuffer: 1 << 28 });
  const j = fs.existsSync(json) ? JSON.parse(fs.readFileSync(json, 'utf8')) : null;
  const failed = [];
  for (const f of j?.testResults ?? []) {
    const name = path.relative(path.join(root, dirOf(pkg)), f.name);
    const bad = f.assertionResults.filter((a) => a.status === 'failed');
    for (const a of bad) failed.push({ file: name, test: a.fullName, why: (a.failureMessages?.[0] ?? '').split('\n').slice(0, 2).join(' ').slice(0, 260) });
    if (f.status === 'failed' && !bad.length) failed.push({ file: name, test: '(the file did not load)', why: (f.message ?? '').slice(0, 260) });
  }
  return { code: r.status, s: Math.round((Date.now() - t0) / 1000), files: j?.testResults?.length ?? null, passed: j?.numPassedTests ?? null, skipped: j?.numPendingTests ?? null, failed, tail: j ? '' : `${r.stdout}${r.stderr}`.slice(-800) };
};
// Another package is read through its build, so a mistake there counts only once that is built again.
const rebuild = (m) => {
  if (!m.build) return;
  const b = spawnSync('pnpm', ['--filter', `@intafaced/${m.build}`, 'build'], { cwd: root, encoding: 'utf8' });
  if (b.status !== 0) throw new Error(`${m.id}: build failed ${(b.stdout + b.stderr).slice(-600)}`);
};
const rows = [];
for (const m of all.filter((_, x) => x % n === k - 1)) {
  const { f, was, s } = apply(m);
  let near, whole;
  try {
    fs.writeFileSync(f, s);
    rebuild(m);
    near = vitest(m.pkg, ['run']);
  } finally {
    fs.writeFileSync(f, was);
    rebuild(m);
  }
  const seen = [...near.failed, ...(whole?.failed ?? [])];
  const files = [...new Set(seen.map((x) => x.file))];
  const clean = files.length ? vitest(m.pkg, ['run', ...files]) : null;
  const real = seen.filter((x) => !clean.failed.some((y) => y.file === x.file && y.test === x.test));
  const row = { id: m.id, file: m.file, what: m.what, noticed: real.length > 0, by: real, alsoRedWithoutIt: clean?.failed ?? [], near: { ...near, failed: near.failed.length }, whole: whole && { ...whole, failed: whole.failed.length } };
  rows.push(row);
  fs.writeFileSync(out, JSON.stringify(rows, null, 1));
  console.log(`${row.noticed ? 'NOTICED' : 'MISSED '} ${m.id} ${m.what} | near ${near.files} files ${near.s}s${whole ? `, whole ${whole.files} files ${whole.passed} passed ${whole.s}s` : ''}`);
  for (const x of real.slice(0, 5)) console.log(`    ${x.file} > ${x.test} :: ${x.why}`);
  if (near.tail || whole?.tail) console.log('    NO REPORT', near.tail || whole.tail);
}
