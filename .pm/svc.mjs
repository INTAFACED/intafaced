// Temporary: plants every mistake of a service at once, runs its own tests, and runs the files that failed once more without them. Never merged.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, relative } from 'node:path';
const PM = process.env.PM_DIR;
const OUT = process.env.PM_OUT;
const ROOT = process.cwd();
const job = JSON.parse(process.env.PM_JOB);
mkdirSync(OUT, { recursive: true });
const all = JSON.parse(readFileSync(join(PM, 'svcm2.json'), 'utf8'));
const results = {};
const save = () => writeFileSync(join(OUT, 'results.json'), JSON.stringify(results, null, 1));
function vitest(svc, args) {
  const cwd = join(ROOT, 'services', svc);
  const out = join(OUT, 'v.json');
  rmSync(out, { force: true });
  const r = spawnSync('pnpm', ['exec', 'vitest', ...args, '--reporter=json', `--outputFile=${out}`], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 1 << 29,
    timeout: 45 * 60000,
    killSignal: 'SIGKILL',
  });
  if (!existsSync(out)) return { error: (r.stdout + r.stderr).slice(-1500), files: 0, failed: [] };
  const j = JSON.parse(readFileSync(out, 'utf8'));
  return {
    files: j.testResults.length,
    failed: j.testResults
      .filter((f) => f.status !== 'passed')
      .map((f) => ({
        file: relative(cwd, f.name),
        msg: (f.message ?? '').slice(0, 300),
        tests: f.assertionResults
          .filter((a) => a.status === 'failed')
          .map((a) => a.fullName.slice(0, 220) + ' || ' + (a.failureMessages?.[0] ?? '').slice(0, 260)),
      })),
  };
}
const man = JSON.parse(readFileSync(join(PM, 'new', 'manifest.json'), 'utf8'));
const OLD = {
  'svc-ops': [],
  'svc-identity': ['src/auth/action', 'src/controls', 'src/staff', 'src/action-approval'],
  'svc-edge': ['control-plane', 'matching-proxy'],
  'svc-support': [],
};
function plant(list) {
  const before = new Map();
  for (const m of list) {
    if (!before.has(m.file)) before.set(m.file, readFileSync(m.file, 'utf8'));
    const src = readFileSync(m.file, 'utf8');
    if (src.split(m.find).length !== 2) throw new Error(m.id);
    writeFileSync(
      m.file,
      src.replace(m.find, () => m.repl),
    );
  }
  return () => {
    for (const [f, t] of before) writeFileSync(f, t);
  };
}
for (const svc of job.svcs ?? []) {
  const mine = all.filter((m) => m.svc === svc);
  const news = man.filter((n) => n.svc === svc);
  const files = news.map((n) => relative(join('services', svc), n.f));
  const r = (results[svc] = { one: {} });
  if (OLD[svc] && mine.some((m) => m.r === 2)) {
    const undo = plant(mine.filter((m) => m.r === 2));
    r.old = vitest(svc, ['run', ...OLD[svc], '--exclude', '**/wire-replay.test.ts', '--exclude', '**/node_modules/**']);
    undo();
    if (r.old.failed.length) r.oldClean = vitest(svc, ['run', ...r.old.failed.map((f) => f.file)]);
    save();
  }
  for (const n of news) copyFileSync(join(PM, 'new', n.n), n.f);
  r.clean = vitest(svc, ['run', ...files]);
  console.log('PMCLEAN ' + svc + ' ' + JSON.stringify(r.clean).slice(0, 8000));
  save();
  for (const m of mine) {
    const undo = plant([m]);
    const got = vitest(svc, ['run', ...files]);
    undo();
    r.one[m.id] = got.error
      ? { error: got.error }
      : got.failed.flatMap((f) => (f.tests.length ? f.tests : [f.file + ' ' + f.msg])).map((t) => t.slice(0, 400));
    console.log('PMONE ' + m.id + ' ' + JSON.stringify(r.one[m.id]).slice(0, 700));
    save();
  }
}
if (job.rust) {
  copyFileSync(join(PM, 'cards_own_rules_db.rs.txt'), 'crates/svc-bank/tests/cards_own_rules_db.rs');
  const it = readFileSync('crates/svc-bank/tests/it.rs', 'utf8');
  const at = '#[path = "cards_reads_db.rs"]\n';
  writeFileSync('crates/svc-bank/tests/it.rs', it.replace(at, '#[path = "cards_own_rules_db.rs"]\nmod cards_own_rules_db;\n' + at));
  const cargo = () => {
    const r = spawnSync('cargo', ['test', '-p', 'svc-bank', '--locked', '--no-fail-fast', '--test', 'it', '--', 'cards_own_rules_db'], {
      encoding: 'utf8',
      maxBuffer: 1 << 29,
      timeout: 60 * 60000,
    });
    return (r.stdout + r.stderr).slice(-6000);
  };
  results.clean = cargo();
  console.log(results.clean);
  save();
  const f = 'crates/svc-bank/src/cards/moves/decide.rs';
  let t = readFileSync(f, 'utf8');
  for (const [a, b] of [
    ['return Ok(Some("bank.card_category_blocked"));', '{}'],
    ['return Ok(Some("bank.card_merchant_blocked"));', '{}'],
    ['return Ok(Some("bank.card_country_blocked"));', '{}'],
    [
      '(spent + funding > limit).then_some("bank.card_daily_limit_exceeded")',
      '(spent + funding > limit && false).then_some("bank.card_daily_limit_exceeded")',
    ],
    ['if used >= allowed {', 'if used >= allowed && false {'],
    ['Some(PinVerdict::Wrong) => Some("bank.card_pin_wrong")', 'Some(PinVerdict::Wrong) => None'],
  ]) {
    if (t.split(a).length !== 2) throw new Error(a);
    t = t.replace(a, () => b);
  }
  writeFileSync(f, t);
  results.planted = cargo();
  console.log(results.planted);
  save();
}
