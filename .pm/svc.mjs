// Temporary: plants every mistake of a service at once, runs its own tests, and runs the files that failed once more without them. Never merged.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, relative } from 'node:path';
const PM = process.env.PM_DIR;
const OUT = process.env.PM_OUT;
const ROOT = process.cwd();
const job = JSON.parse(process.env.PM_JOB);
mkdirSync(OUT, { recursive: true });
const all = JSON.parse(readFileSync(join(PM, 'svcm.json'), 'utf8'));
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
for (const svc of job.svcs ?? []) {
  const mine = all.filter((m) => m.svc === svc);
  const before = new Map();
  for (const m of mine) {
    if (!before.has(m.file)) before.set(m.file, readFileSync(m.file, 'utf8'));
    const src = readFileSync(m.file, 'utf8');
    if (src.split(m.find).length !== 2) throw new Error(m.id);
    writeFileSync(
      m.file,
      src.replace(m.find, () => m.repl),
    );
  }
  const files = [...new Set(mine.map((m) => relative(join('services', svc), m.file)))];
  const planted = vitest(svc, svc === 'svc-trade' ? ['related', '--run', ...files] : ['run']);
  for (const [f, t] of before) writeFileSync(f, t);
  const again = planted.failed.length ? vitest(svc, ['run', ...planted.failed.map((f) => f.file)]) : { failed: [] };
  const own = new Set(again.failed.map((f) => f.file));
  results[svc] = {
    files: planted.files,
    error: planted.error,
    failsAnyway: [...own],
    failed: planted.failed.filter((f) => !own.has(f.file)),
  };
  console.log('PMSVC ' + svc + ' ' + JSON.stringify(results[svc]).slice(0, 60000));
  save();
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
