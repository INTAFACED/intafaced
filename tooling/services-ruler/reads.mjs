// What the trade service pays for asking the exchange beside it: the reads of one open desk, through fetch and over an open line, turn about.
import { fork } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const REPO = process.cwd();
const app = (file) => import(pathToFileURL(path.resolve(REPO, file)).href);
if (process.argv[3] === 'exchange') {
  const { serveTestVenue } = await app('tooling/scripts/local-test-venue.mjs');
  const started = await serveTestVenue({ host: '127.0.0.1', port: 9300, appEnv: 'dev', betaPosture: undefined, kind: 'practice-test', practiceFile: path.join(process.argv[2], 'p.sqlite') });
  process.send(started.url);
} else {
  const { fastEmitProjects, listWorkspacePackageDirs } = await app('tooling/scripts/fast-emit-ts.mjs');
  await fastEmitProjects(REPO, [...listWorkspacePackageDirs(REPO), 'services/svc-trade']);
  const { mkdirSync } = await import('node:fs');
  mkdirSync(process.argv[2], { recursive: true });
  const child = fork(fileURLToPath(import.meta.url), [process.argv[2], 'exchange'], { env: { ...process.env, APP_ENV: 'dev', LOCAL_STACK_LIVE_TEST_NETWORK: 'on' } });
  const baseUrl = await new Promise((r) => child.once('message', r));
  const { HttpUserVenue } = await app('services/svc-trade/dist/venue/http-user-venue.js');
  const ways = {
    'through fetch': await HttpUserVenue.connect({ baseUrl, timeoutMs: 10_000, fetch: (url, init) => fetch(url, init) }),
    'over an open line': await HttpUserVenue.connect({ baseUrl, timeoutMs: 10_000 }),
  };
  const [first] = Object.values(ways);
  const account = { venueId: first.venue.id, owner: '0x1111111111111111111111111111111111111111', subAccount: null };
  const symbol = (await first.markets(account)).value.find((m) => /^BTC/.test(m.symbol))?.symbol ?? (await first.markets(account)).value[0].symbol;
  const desk = (v) => [
    v.balances(account), v.openOrders(account), v.positions(account), v.accountSummary(account), v.fills(account, new Date(0)),
    v.perpetualPrices(), v.markets(account), v.leverage(account, symbol), v.accountMode(account), v.bestPrices(symbol), v.feeStatus(account), v.marketMargin(account, symbol),
  ];
  const plain = (x) => JSON.stringify(x, (k, v) => (['asOf', 'reportedAt', 'time', 'at'].includes(k) ? undefined : typeof v === 'bigint' ? `${v}n` : v));
  const seen = {};
  const run = async (name, rounds) => {
    const [cpu, from] = [process.cpuUsage(), performance.now()];
    let last;
    let said = 0;
    for (let i = 0; i < rounds; i++) {
      last = await Promise.allSettled(desk(ways[name]));
      said += last.length;
    }
    const used = process.cpuUsage(cpu);
    const what = last.map((r) => (r.status === 'fulfilled' ? plain(r.value) : `no: ${r.reason?.message}`));
    seen[name] = what.map((t) => crypto.createHash('sha256').update(t).digest('hex').slice(0, 10));
    return { ms: (used.user + used.system) / 1000 / said, wall: (performance.now() - from) / rounds, bytes: what.map((t) => t.length) };
  };
  for (const name of Object.keys(ways)) console.log(name, JSON.stringify((await run(name, 150)).bytes));
  const rows = {};
  for (let go = 0; go < 5; go++) for (const name of Object.keys(ways)) (rows[name] ??= []).push(await run(name, 250));
  for (const [name, all] of Object.entries(rows)) console.log(`${name}: processor ms a read ${all.map((r) => r.ms.toFixed(3)).join(' ')}; 12 at once take ms ${all.map((r) => r.wall.toFixed(2)).join(' ')}`);
  console.log('same answers:', JSON.stringify(Object.values(seen)[0]) === JSON.stringify(Object.values(seen)[1]), JSON.stringify(seen));
  child.kill('SIGKILL');
  process.exit(0);
}
