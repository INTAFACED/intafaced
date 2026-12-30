// One machine's share of the plan. `faults`: plant one, run each pass, put the file back. `time`: the same tests with and without the laws.
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const plan = JSON.parse(readFileSync('.bench/bench-press/plan.json', 'utf8')), me = Number(process.argv[2]);
const LAWS = 'src/next/laws-press.test.tsx', APP = 'apps/customer';
mkdirSync('out', { recursive: true });
const lawsOf = {};
for (const p of plan.passes ?? []) lawsOf[p.name] = p.laws && existsSync(`.bench/bench-press/${p.laws}`) ? readFileSync(`.bench/bench-press/${p.laws}`, 'utf8') : readFileSync(`${APP}/${LAWS}`, 'utf8');
function vitest(app, args, name, of) {
  // What stands for the file in question: every test of next/ that reaches it, except the laws themselves.
  if (args[0] === 'RELATED') args = ['related', `src/next/ui/${of ?? 'columns/state.tsx'}`, '--exclude', LAWS, '--exclude', 'src/{app,features,design,lib,voice}/**'];
  if (args[0] === 'ALL') args = ['related', `src/next/ui/${of ?? 'columns/state.tsx'}`, '--exclude', 'src/{app,features,design,lib,voice}/**'];
  const run = args[0] === 'related' ? ['--run'] : ['run'];
  const json = `${process.cwd()}/out/.${name}.json`, began = Date.now();
  rmSync(json, { force: true });
  return new Promise((done) => {
    const kid = spawn('node_modules/.bin/vitest', [...(run[0] === 'run' ? ['run', ...args] : [...args, '--run']), '--reporter=default', '--reporter=json', `--outputFile.json=${json}`], { cwd: app, env: { ...process.env, CI: '1' } });
    let log = '';
    kid.stdout.on('data', (d) => (log += d)), kid.stderr.on('data', (d) => (log += d));
    const stop = setTimeout(() => kid.kill('SIGKILL'), 600_000);
    kid.on('close', (code) => {
      clearTimeout(stop);
      let failed = [], tests = 0, slow = [];
      try {
        const r = JSON.parse(readFileSync(json, 'utf8'));
        tests = r.numTotalTests;
        for (const f of r.testResults) {
          if (f.status === 'failed' && !f.assertionResults.some((a) => a.status === 'failed')) failed.push({ file: f.name.split('/src/')[1], test: '(the file)', says: String(f.message).slice(0, 600) });
          for (const a of f.assertionResults) {
            if (a.status === 'failed') failed.push({ file: f.name.split('/src/')[1], test: a.fullName, says: String(a.failureMessages[0]).slice(0, 700) });
            if (args.includes(LAWS)) slow.push([Math.round(a.duration ?? 0), a.fullName]);
          }
        }
      } catch {}
      rmSync(json, { force: true });
      done({ code, s: Math.round((Date.now() - began) / 100) / 10, tests, failed, slow, tail: code && !failed.length ? log.slice(0, 1500) + ' … ' + log.slice(-500) : undefined, sums: log.match(/Duration.*/)?.[0] });
    });
  });
}
const sound = async (name, r) => {
  // Only against a green run that really tested something does a red one say anything.
  if (r.code || r.tests < 100) { say({ mode: 'unchanged', pass: name, ...r }); console.error('unchanged code is not green', r.tail ?? ''); process.exit(1); }
  return r;
};
const results = [], keep = () => writeFileSync(`out/shard-${me}.json`, JSON.stringify(results, null, 1));
const say = (r) => { results.push(r); keep(); console.log(JSON.stringify({ ...r, slow: undefined, failed: r.failed?.map((f) => f.test).slice(0, 4) })); };
if (plan.reach && me === 0) {
  const was = readFileSync(`${APP}/${LAWS}`, 'utf8');
  writeFileSync(`${APP}/${LAWS}`, readFileSync('.bench/bench-press/reach.tsx', 'utf8'));
  process.env.REACH = `${process.cwd()}/out/reach.json`;
  say({ mode: 'reach', ...(await vitest(APP, [LAWS], 'reach')) });
  writeFileSync(`${APP}/${LAWS}`, was);
}
if (plan.timeLaws) writeFileSync(`${APP}/${LAWS}`, readFileSync(`.bench/bench-press/${plan.timeLaws}`, 'utf8'));
if (plan.profile && me === 0) {
  mkdirSync('out/prof', { recursive: true });
  execFileSync('node_modules/.bin/vitest', ['run', LAWS, '--pool=forks', `--execArgv=--cpu-prof`, `--execArgv=--cpu-prof-dir=${process.cwd()}/out/prof`], { cwd: APP, stdio: 'inherit' });
}
if (plan.time) {
  await sound('warm', await vitest(APP, [LAWS], 'warm'));
  for (let i = 0; i < 3; i++) say({ mode: 'alone', ...(await vitest(APP, [LAWS], 'x')) });
  for (let i = 0; i < plan.time; i++) {
    const order = (i + me) % 2 ? ['with', 'without'] : ['without', 'with'];
    for (const mode of order) say({ mode, ...(await vitest(APP, mode === 'with' ? ['src/next'] : ['src/next', '--exclude', LAWS], 'x')) });
  }
}
const mine = (plan.faults ?? []).filter((_, i) => i % plan.shards === me);
if (mine.length) {
  const lanes = plan.lanes ?? 1, apps = [APP];
  if (true) await sound('warm', await vitest(APP, [LAWS], 'warm'));
  // The unchanged code first: only against a green one does red say anything.
  for (const p of plan.passes) { writeFileSync(`${APP}/${LAWS}`, lawsOf[p.name]); say({ mode: 'unchanged', pass: p.name, ...(await sound(p.name, await vitest(APP, p.args, 'clean'))) }); }
  // Copies only now: the packages were built by the run above, and two of one name can't be built.
  for (let l = 1; l < lanes; l++) { cpSync(APP, `apps/customer${l}`, { recursive: true, verbatimSymlinks: true }); apps.push(`apps/customer${l}`); }
  await Promise.all(apps.map(async (app) => {
    for (let f; (f = mine.shift()); ) {
      const at = `${app}/src/next/ui/${f.file}`, was = readFileSync(at, 'utf8');
      if (!was.slice(f.a, f.b).startsWith(f.from.slice(0, 100))) { say({ id: f.id, moved: true }); continue; }
      writeFileSync(at, was.slice(0, f.a) + f.to + was.slice(f.b));
      try {
        for (const p of plan.passes) { writeFileSync(`${app}/${LAWS}`, lawsOf[p.name]); say({ id: f.id, file: f.file, line: f.line, op: f.op, pass: p.name, ...(await vitest(app, p.args, f.id, f.file)), slow: undefined }); }
      } finally { writeFileSync(at, was); }
    }
  }));
}
keep();
if (results.some((r) => r.mode && r.code)) { console.error('unchanged code is not green'); process.exit(1); }
