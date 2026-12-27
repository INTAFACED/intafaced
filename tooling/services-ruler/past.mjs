// The past of an account, read the old way and the new one: how many questions, how much of the exchange's weight, how long.
// past.mjs <out dir> : makes one file of main's reader and one of this checkout's, and runs them turn about, three times each.
// past.mjs one <file> : one run of one of them.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-20T12:34:00.000Z');
const LATE_MS = 100;
const COINS = ['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE', 'LINK', 'AAVE'];

async function one(file) {
  const { HyperliquidTestnetUserVenue } = await import(pathToFileURL(file).href);
  const wait = (ms) => new Promise((go) => setTimeout(go, ms));
  const fill = (n, time) => ({ coin: COINS[n % 8], px: `${2000 + (n % 977)}.${n % 10}`, sz: `0.0${(n % 9) + 1}`, side: n % 2 ? 'A' : 'B', time, startPosition: '1.5', dir: n % 2 ? 'Close Long' : 'Open Long', closedPnl: n % 2 ? `${n % 5 ? '-' : ''}0.${String(n).padStart(6, '0')}1` : '0.0', hash: '0x0', oid: n, crossed: n % 3 === 0, fee: `0.00${(n % 89) + 1}`, tid: 1_000_000 + n, feeToken: 'USDC' });
  const trades = (count) => Array.from({ length: count }, (_, i) => fill(i, NOW - 2 * DAY - Math.floor((count - 1 - i) / 3) * 7 * MINUTE));
  const funding = [];
  for (let day = NOW - (NOW % DAY) - 120 * DAY; day <= NOW; day += DAY)
    for (const h of day < NOW - 12 * DAY ? [0] : Array.from({ length: 24 }, (_, i) => i))
      for (const [c, coin] of COINS.entries())
        if (day + h * HOUR <= NOW) funding.push({ time: day + h * HOUR, hash: '0x0', delta: { type: 'funding', coin, usdc: `${(h + c) % 3 ? '-' : ''}0.${String(((h * 7 + c * 13) % 97) + 1).padStart(4, '0')}`, szi: '1.5', fundingRate: '0.00001', nSamples: day < NOW - 12 * DAY ? 24 : null } });

  let now = NOW, count = 0, weight = 0;
  const pasts = new Map();
  const venue = (more = {}, lateMs = 0) =>
    new HyperliquidTestnetUserVenue({
      appEnv: 'test', timeoutMs: 20_000, shareReads: true, lane: () => 'person', clock: () => new Date(now), ...more,
      fetch: async (_url, init) => {
        const body = JSON.parse(init.body);
        let answer = [];
        if (body.type === 'meta') answer = { universe: COINS.map((name) => ({ name, szDecimals: 4, maxLeverage: 25 })) };
        else if (body.type === 'spotMeta') answer = { tokens: [{ name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0 }], universe: [] };
        else {
          const cap = body.type === 'userFunding' ? 500 : 2000;
          answer = (pasts.get(`${body.type} ${body.user}`) ?? []).filter(({ time }) => time >= body.startTime && time <= (body.endTime ?? Infinity)).slice(0, cap);
          count += 1; weight += 20 + Math.floor(answer.length / 20);
        }
        if (lateMs) await wait(lateMs);
        return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
      },
    });
  const account = (end) => ({ venueId: 'hyperliquid-testnet', owner: `0x${end.padStart(40, '0')}`, subAccount: null });
  const text = (value) => JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? `${v}n` : v));
  const digest = (value) => createHash('sha256').update(text(value)).digest('hex').slice(0, 16);
  const sum = (list, of) => String(list.reduce((all, row) => all + (of(row) ?? 0n), 0n));
  const out = {};

  /** Opened a moment ago, and a minute later again. */
  const again = async (what, read, totals) => {
    const v = venue({}, LATE_MS);
    await read(v);
    now += MINUTE; count = weight = 0;
    const [cpu, from] = [process.cpuUsage(), performance.now()];
    const { value } = await read(v);
    const ms = performance.now() - from;
    const used = process.cpuUsage(cpu);
    out[what] = { rows: value.length, questions: count, weight, waitedMs: Math.round(ms), cpuMs: Math.round((used.user + used.system) / 1000), totals: totals(value), digest: digest(value) };
  };
  pasts.set(`userFillsByTime ${account('a1').owner}`, trades(7_000));
  pasts.set(`userFunding ${account('a1').owner}`, funding);
  await again('7,000 trades', (v) => v.fills(account('a1'), new Date(0)), (list) => ({ made: sum(list, (f) => f.realisedPnl), fees: sum(list, (f) => f.venueFee) }));
  await again('120 days of funding on 8 markets', (v) => v.fundingPayments(account('a1'), new Date(0)), (list) => ({ paid: sum(list, (f) => f.amount) }));

  // 9,000 trades beside three other people, each with their share of a minute
  const budget = { limit: 1_150, background: 300, backgroundFloor: 100, orderFloor: 100, watch: 100, perAccount: 300, waitMs: 0 };
  pasts.set(`userFillsByTime ${account('a2').owner}`, trades(9_000));
  const v = venue({ budget });
  count = weight = 0;
  let minutes = 0, value = null;
  for (; minutes < 30 && value === null; minutes += 1) {
    await Promise.all(['b1', 'b2', 'b3'].map((end) => v.fills(account(end), new Date(0))));
    value = await v.fills(account('a2'), new Date(0)).then((read) => read.value, () => null);
    now += MINUTE + 1_000;
  }
  out['9,000 trades beside three others'] = { there: value === null ? 'never in 30 minutes' : `in minute ${minutes}`, rows: value?.length ?? 0, questions: count, weight, ...(value ? { digest: digest(value) } : {}) };
  process.stdout.write(`${JSON.stringify(out)}\n`);
}

if (process.argv[2] === 'one') await one(process.argv[3]);
else {
  const OUT = process.argv[2];
  fs.mkdirSync(OUT, { recursive: true });
  const REPO = process.cwd();
  const git = (...args) => { const r = spawnSync('git', args, { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim(); };
  git('fetch', '-q', '--depth', '1', 'origin', 'main');
  const MAIN = path.join(REPO, '.main');
  if (!fs.existsSync(MAIN)) git('worktree', 'add', '-q', '--detach', MAIN, 'FETCH_HEAD');
  const { resolveEsbuild } = await import(pathToFileURL(path.join(REPO, 'tooling/scripts/fast-emit-ts.mjs')).href);
  const esbuild = resolveEsbuild(REPO);
  /** Our own packages straight from the source of this root, everything else from the one install. */
  const bundle = async (root, name) => {
    const outfile = path.join(REPO, `past-${name}.mjs`);
    await esbuild.build({
      entryPoints: [path.join(root, 'packages/venue-hyperliquid/src/venue.ts')], outfile, bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'error',
      banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
      nodePaths: [path.join(REPO, 'packages/venue-hyperliquid/node_modules'), path.join(REPO, 'packages/venue-contracts/node_modules'), path.join(REPO, 'packages/ledger-client/node_modules'), path.join(REPO, 'packages/contracts/node_modules')],
      plugins: [{ name: 'ours', setup(b) {
        b.onResolve({ filter: /^@intafaced\// }, ({ path: want }) => {
          const [, pkg, ...rest] = want.split('/');
          const dir = path.join(root, 'packages', pkg);
          const to = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).exports[rest.length ? `./${rest.join('/')}` : '.'];
          return { path: path.join(dir, (to.default ?? to).replace('/dist/', '/src/').replace(/\.js$/, '.ts')) };
        });
      } }],
    });
    return outfile;
  };
  const files = { before: await bundle(MAIN, 'before'), after: await bundle(REPO, 'after') };
  const runs = { before: [], after: [] };
  for (let go = 0; go < 3; go++)
    for (const name of go % 2 ? ['after', 'before'] : ['before', 'after']) {
      const r = spawnSync(process.execPath, [process.argv[1], 'one', files[name]], { encoding: 'utf8', maxBuffer: 1 << 26 });
      if (r.status !== 0) throw new Error(`${name}: ${r.stderr}`);
      runs[name].push(JSON.parse(r.stdout));
    }
  for (const what of Object.keys(runs.before[0])) {
    console.log(`\n== ${what}`);
    for (const name of ['before', 'after']) for (const run of runs[name]) console.log(name.padEnd(7), JSON.stringify(run[what]));
  }
  const digests = (what) => new Set([...runs.before, ...runs.after].map((run) => run[what].digest).filter(Boolean)).size;
  for (const what of Object.keys(runs.before[0])) console.log(`${what}: ${digests(what)} different answer(s) in six runs`);
  fs.writeFileSync(path.join(OUT, 'past.json'), JSON.stringify(runs, null, 1));
}
