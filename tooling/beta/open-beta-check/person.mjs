// Runs with a checkout's own gates: `before` signs a TEST person in and counts every table, `after` says what is still there.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const [mode, checkout, noteFile] = process.argv.slice(2);
const gates = await import(pathToFileURL(path.join(checkout, 'tooling/scripts/local-test-gates.mjs')).href);
const ctx = await gates.makeContext({ log: () => {} });
const ports = ctx.marker.ports;
const PSQL = ['/opt/homebrew/opt/postgresql@16/bin/psql', '/usr/lib/postgresql/16/bin/psql'].find((f) => fs.existsSync(f)) ?? 'psql';
const sql = (role, text) => {
  const args = [
    '-X',
    '-At',
    '-F',
    '\t',
    '-h',
    '127.0.0.1',
    '-p',
    String(ports.postgres),
    '-U',
    role,
    '-d',
    ctx.marker.database.name,
    '-c',
    text,
  ];
  const r = spawnSync(PSQL, args, { encoding: 'utf8', env: { PATH: '/usr/bin:/bin', PGPASSWORD: ctx.secrets.pgService } });
  return r.status === 0 ? r.stdout.trim().split('\n').filter(Boolean) : null;
};
const counts = {};
for (const schema of [
  'identity',
  'ledger',
  'pay',
  'bank',
  'trade',
  'support',
  'notify',
  'p2p',
  'academy',
  'ops',
  'agents',
  'protocol',
  'tax',
  'quant',
]) {
  const tables = sql(`svc_${schema}`, `SELECT tablename FROM pg_tables WHERE schemaname = '${schema}'`) ?? [];
  if (tables.length === 0) continue;
  const each = tables.map((t) => `SELECT '${t}', count(*) FROM ${schema}."${t}"`).join(' UNION ALL ');
  for (const row of sql(`svc_${schema}`, each) ?? []) counts[`${schema}.${row.split('\t')[0]}`] = Number(row.split('\t')[1]);
}
const signIn = async () => {
  const vault = fs.readdirSync(ctx.paths.stateDir).find((f) => /founder.*\.json$/i.test(f) && gates.founderSignIns(readJson(f)).length > 0);
  const op = { ...gates.founderSignIns(readJson(vault))[0] };
  return { token: await gates.founderSignIn(ctx, 'a', op), userId: op.userId };
};
function readJson(name) {
  try {
    return JSON.parse(fs.readFileSync(path.join(ctx.paths.stateDir, name), 'utf8'));
  } catch {
    return null;
  }
}
const meOf = async (token) => {
  const r = await ctx.edge.query('identity', 'me', undefined, token);
  return r.json?.result?.data?.userId ?? `refused ${r.status}`;
};
if (mode === 'before') {
  const { token } = await signIn();
  const me = await meOf(token);
  fs.writeFileSync(noteFile, JSON.stringify({ token, me, counts }), { mode: 0o600 });
  console.log(
    JSON.stringify({
      signedIn: /^[0-9a-f-]{36}$/.test(me),
      tables: Object.keys(counts).length,
      rows: Object.values(counts).reduce((a, b) => a + b, 0),
    }),
  );
} else {
  const was = JSON.parse(fs.readFileSync(noteFile, 'utf8'));
  const me = await meOf(was.token);
  const fresh = await signIn().then(
    async ({ token }) => (await meOf(token)) === was.me,
    (e) => String(e.message).slice(0, 200),
  );
  const lost = Object.entries(was.counts)
    .filter(([t, n]) => !(counts[t] >= n))
    .map(([t, n]) => `${t} ${n} -> ${counts[t]}`);
  console.log(
    JSON.stringify({
      sameSessionStillWorks: me === was.me ? true : me,
      signsInAgain: fresh,
      tables: Object.keys(counts).length,
      tablesWithFewerRows: lost,
    }),
  );
}
