// Temporary: runs a service's tests once, one at a time, and records every refusal the database gave and every refusal a door gave, with the test that met it. Never merged.
import { spawn, spawnSync, execSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
const PM = process.env.PM_DIR,
  OUT = process.env.PM_OUT,
  ROOT = process.cwd(),
  HITS = '/tmp/pm-hits',
  PG = 'postgres://intafaced:intafaced@localhost:5432/intafaced';
mkdirSync(OUT, { recursive: true });
const job = JSON.parse(process.env.PM_JOB);
const dirOf = (svc) => ['crates', 'services', 'packages'].map((d) => `${d}/${svc}`).find((d) => existsSync(d));
const sh = (c) => execSync(c, { encoding: 'utf8', maxBuffer: 1 << 30 });
spawnSync(
  'psql',
  [
    PG,
    '-qc',
    "ALTER SYSTEM SET log_error_verbosity = 'verbose'",
    '-c',
    "ALTER SYSTEM SET log_min_error_statement = 'panic'",
    '-c',
    "ALTER SYSTEM SET log_line_prefix = '@@%m|'",
    '-c',
    "ALTER SYSTEM SET log_timezone = 'UTC'",
    '-c',
    'SELECT pg_reload_conf()',
  ],
  { stdio: 'inherit' },
);
const pg = sh('docker ps -q --filter ancestor=postgres:16-alpine').trim().split('\n')[0];
const results = [];
const norm = (s) =>
  s
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<id>')
    .replace(/0x[0-9a-f]{6,}/gi, '<hex>')
    .replace(/\d+/g, '#')
    .replace(/"[^"]{25,}"/g, '"…"')
    .slice(0, 160);
function dbErrors(since) {
  const r = spawnSync('docker', ['logs', '--since', since, pg], { encoding: 'utf8', maxBuffer: 1 << 30 });
  const seen = [];
  let cur;
  for (const l of (r.stdout + r.stderr).split('\n')) {
    const m = l.match(
      /^@@(\S+ \S+) \w+\|(ERROR|DETAIL|HINT|CONTEXT|SCHEMA NAME|TABLE NAME|COLUMN NAME|CONSTRAINT NAME|LOCATION|LOG|FATAL|STATEMENT|WARNING|NOTICE):\s*(.*)$/,
    );
    if (!m) continue;
    if (m[2] === 'ERROR') {
      const e = m[3].match(/^(\w{5}): (.*)$/) ?? [null, '?????', m[3]];
      cur = { at: Date.parse(m[1].replace(' ', 'T') + 'Z'), state: e[1], msg: e[2] };
      seen.push(cur);
    } else if (cur && m[2] !== 'LOG' && m[2] !== 'STATEMENT') cur[m[2]] ??= m[3];
  }
  return seen.map((e) => {
    const c = e['CONSTRAINT NAME'],
      fn = e.CONTEXT?.match(/PL\/pgSQL function ([\w."]+)\(.*?\) line (\d+)/);
    const what = c
      ? `${e['TABLE NAME'] ?? ''}.${c}`
      : e['COLUMN NAME']
        ? `${e['TABLE NAME']}.${e['COLUMN NAME']}`
        : fn
          ? `${fn[1].split('.').pop()}:${fn[2]} ${norm(e.msg)}`
          : norm(e.msg);
    return { at: e.at, key: `${e.state} ${what}` };
  });
}
const PROBE_RS = `
#[doc(hidden)]
pub fn pm_door(method: &str, url: &str, status: u16, body: &str) {
    if status < 400 { return; }
    use std::io::Write as _;
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let path = url.split('?').next().unwrap_or("").replace(['\\t', '\\n'], " ");
    let b: String = body.chars().take(700).collect::<String>().replace(['\\t', '\\n'], " ");
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(format!("${HITS}/{}.txt", std::process::id())) {
        let _ = f.write_all(format!("{t}\\t{method} {path}\\t{status}\\t{b}\\n").as_bytes());
    }
}
`;
// [file, the function's signature line, the arguments it passes on, how to read its answer]
const DOORS = {
  'svc-bank': [
    'door/mod.rs',
    /    pub fn handle_from\(&self, req: &Request<'_>, request_id: &str, peer: &str\) -> Response \{/,
    'handle_from',
    'req, request_id, peer',
    'Response',
  ],
  'svc-academy': [
    'door/mod.rs',
    /    pub fn handle_from\(&self, req: &Request<'_>, request_id: &str, peer: &str\) -> Response \{/,
    'handle_from',
    'req, request_id, peer',
    'Response',
  ],
  'svc-agents': [
    'door/mod.rs',
    /    pub fn handle_as\(&self, req: &Request<'_>, request_id: &str\) -> Response \{/,
    'handle_as',
    'req, request_id',
    'Response',
  ],
  'svc-tax': [
    'wire.rs',
    /    pub fn handle_as\(&self, req: &Request<'_>, request_id: &str\) -> Response \{/,
    'handle_as',
    'req, request_id',
    'Response',
  ],
  'svc-dex': [
    'door.rs',
    /    pub fn handle_as\(&self, req: &Request<'_>, request_id: &str\) -> Response \{/,
    'handle_as',
    'req, request_id',
    'Response',
  ],
  'svc-ledger': [
    'door/mod.rs',
    /    pub fn decide_as\(&self, req: &Request<'_>, request_id: &str\) -> Outcome \{/,
    'decide_as',
    'req, request_id',
    'Outcome',
  ],
  'svc-matching': ['door/mod.rs', /    pub fn decide\(&self, req: &Request<'_>\) -> Outcome \{/, 'decide', 'req', 'Outcome'],
};
function plantRust(svc) {
  const d = DOORS[svc];
  if (!d) return 0;
  const file = `crates/${svc}/src/${d[0]}`;
  const src = readFileSync(file, 'utf8');
  const m = src.match(d[1]);
  if (!m) return 0;
  const log =
    d[4] === 'Response'
      ? 'crate::pm_door(req.method, req.url, pm_r.status, &pm_r.body);'
      : 'if let Outcome::Answer(a) = &pm_r { crate::pm_door(req.method, req.url, a.status, &a.body); }';
  const inner = m[0].replace(`pub fn ${d[2]}(`, `fn pm_inner_${d[2]}(`);
  writeFileSync(
    file,
    src.replace(m[0], `${m[0]}\n        let pm_r = self.pm_inner_${d[2]}(${d[3]});\n        ${log}\n        pm_r\n    }\n\n${inner}`),
  );
  const lib = `crates/${svc}/src/lib.rs`;
  writeFileSync(lib, readFileSync(lib, 'utf8') + PROBE_RS);
  return 1;
}
const WHO = `const g = globalThis; const w = g.__vitest_worker__; let c = w?.current; let n = ''; while (c && c.name !== undefined && c.type) { n = c.name + (n ? ' > ' + n : ''); c = c.suite; }`;
const put = (door, status, code) =>
  `try { ${WHO} process.getBuiltinModule('node:fs').appendFileSync('${HITS}/' + process.pid + '.txt', [Date.now(), ${door}, ${status}, String(${code} ?? '').replace(/[\\t\\n]/g, ' ').slice(0, 300), w?.filepath ?? '', n.replace(/[\\t\\n]/g, ' ')].join('\\t') + '\\n'); } catch {}`;
function plantTs() {
  let n = 0;
  const seen = new Set();
  for (const f of sh("find node_modules/.pnpm -path '*@trpc/server/dist/initTRPC-*' -name '*.?js' -not -name '*.map'")
    .trim()
    .split('\n')
    .filter(Boolean)) {
    const real = realpathSync(f);
    if (seen.has(real)) continue;
    seen.add(real);
    const s = readFileSync(real, 'utf8');
    const t = s.replace(
      'if (!result.ok) throw result.error;',
      `if (!result.ok) { ${put('(opts.type ?? "") + " " + opts.path', 'result.error?.code', '(result.error?.cause?.code ?? "") + " " + (result.error?.message ?? "")')} throw result.error; }`,
    );
    if (t !== s) {
      rmSync(real);
      writeFileSync(real, t);
      n++;
    }
  }
  for (const f of sh("find node_modules/.pnpm -path '*node_modules/fastify/lib/reply.js'").trim().split('\n').filter(Boolean)) {
    const real = realpathSync(f);
    if (seen.has(real)) continue;
    seen.add(real);
    const s = readFileSync(real, 'utf8');
    const t = s.replace(
      /function onSendEnd \(reply, payload\) \{/,
      (m) =>
        `${m}\n  if (reply.raw.statusCode >= 400 && !String(reply.request?.routeOptions?.url ?? '').includes('/trpc')) { ${put('(reply.request?.method ?? "") + " " + (reply.request?.routeOptions?.url ?? reply.request?.url ?? "")', 'reply.raw.statusCode', 'typeof payload === "string" ? payload : ""')} }`,
    );
    if (t !== s) {
      rmSync(real);
      writeFileSync(real, t);
      n++;
    }
  }
  return n;
}
let ends = [];
function cargo(svc) {
  ends = [];
  return new Promise((done) => {
    const c = spawn('cargo', ['test', '-p', svc, '--locked', '--no-fail-fast', '--', '--test-threads=1']);
    let text = '',
      line = '';
    c.stdout.on('data', (d) => {
      const at = Date.now();
      text += d;
      line += d;
      const parts = line.split('\n');
      line = parts.pop();
      for (const l of parts) {
        const m = l.match(/^test (.+?)(?: - should panic)? \.\.\. (ok|FAILED)/);
        if (m) ends.push({ at, name: m[1] });
      }
    });
    c.stderr.on('data', (d) => (text += d));
    c.on('close', () => done(text));
  });
}
const tsPlanted = job.ts ? plantTs() : 0;
for (const item of job.items) {
  const dir = dirOf(item.svc);
  if (!dir) {
    results.push({ svc: item.svc, set: job.set, error: 'gone' });
    continue;
  }
  const rust = dir.startsWith('crates/');
  rmSync(HITS, { recursive: true, force: true });
  mkdirSync(HITS, { recursive: true });
  const planted = rust ? plantRust(item.svc) : tsPlanted;
  const t = Date.now(),
    since = new Date(t - 1000).toISOString();
  let failed, total, tail;
  let who;
  if (rust) {
    const text = await cargo(item.svc);
    failed = [...text.matchAll(/^test (.+?) \.\.\. FAILED/gm)].map((m) => m[1]);
    total = [...text.matchAll(/^test .+? \.\.\. ok/gm)].length;
    tail = total ? undefined : text.slice(-2500);
    who = (ms) => ends.find((e) => e.at >= ms - 2)?.name ?? '';
  } else {
    const out = join(OUT, 'v.json');
    rmSync(out, { force: true });
    const r = spawnSync(
      'pnpm',
      ['exec', 'vitest', 'run', '--no-file-parallelism', '--reporter=json', `--outputFile=${out}`, `--reporter=${PM}/times.mjs`],
      { cwd: join(ROOT, dir), encoding: 'utf8', maxBuffer: 1 << 29 },
    );
    if (existsSync(out)) {
      const j = JSON.parse(readFileSync(out, 'utf8'));
      failed = j.testResults.filter((f) => f.status !== 'passed').map((f) => relative(join(ROOT, dir), f.name));
      total = j.testResults.length;
    } else tail = (r.stdout + r.stderr).slice(-2500);
    const w = existsSync(`${HITS}/times.tsv`)
      ? readFileSync(`${HITS}/times.tsv`, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => l.split('\t'))
          .map(([a, b, f, n]) => ({ a: +a, b: +b, k: relative(join(ROOT, dir), f) + '\t' + n }))
          .sort((x, y) => x.b - y.b)
      : [];
    who = (ms) => (w.find((x) => x.a - 2 <= ms && ms <= x.b + 2) ?? w.find((x) => x.b >= ms))?.k ?? '';
  }
  const db = {},
    door = {};
  const add = (o, k, v) => {
    (o[k] ??= new Set()).add(v);
  };
  const errs = dbErrors(since);
  for (const e of errs) add(db, e.key, who(e.at));
  for (const f of readdirSync(HITS).filter((f) => f.endsWith('.txt')))
    for (const l of readFileSync(join(HITS, f), 'utf8').split('\n').filter(Boolean)) {
      const [at, d, status, body, file, name] = l.split('\t');
      const code = rust
        ? (body.match(/"(?:reason|code|error|message)"\s*:\s*"([a-z_]+(?:\.[a-z_0-9]+)+)"/)?.[1] ??
          body.match(/"message"\s*:\s*"([^"]{0,80})/)?.[1] ??
          body.slice(0, 60))
        : body;
      add(door, `${norm(d)} ${status} ${norm(code)}`, rust ? who(+at) : file ? relative(join(ROOT, dir), file) + '\t' + name : '');
    }
  const o = { svc: item.svc, set: job.set, planted, sec: Math.round((Date.now() - t) / 1000), total, failed, tail };
  console.log('PMRESULT ' + JSON.stringify({ ...o, db: Object.keys(db).length, door: Object.keys(door).length, dbErrors: errs.length }));
  const list = (x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, [...v].slice(0, 40)]));
  results.push({ ...o, db: list(db), door: list(door) });
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(results));
  if (rust) spawnSync('git', ['checkout', '--', dir]);
}
