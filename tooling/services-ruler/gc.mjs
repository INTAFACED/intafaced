// The recorded minute of the real market read again and again by the market reader, under different settings of the memory cleaner.
// Says for each the processor time of the whole process and what it held, and that every setting ended on the same prices.
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';

const RECORDING = 'https://raw.githubusercontent.com/INTAFACED/intafaced/bench/services-recording/recording/market-messages.jsonl.gz';
const ROUNDS = 25;

if (process.argv[2] === '--one') {
  const { MarketReader } = await import(pathToFileURL(path.resolve('packages/market-reader/dist/index.js')).href);
  const { readFileSync } = await import('node:fs');
  const messages = gunzipSync(readFileSync(process.argv[3])).toString().split('\n').filter(Boolean);
  const names = new Set();
  for (const line of messages) for (const [, coin] of line.matchAll(/"coin":"([^"]+)"/g)) names.add(coin);
  const universe = (dex) => [...names].filter((name) => (name.includes(':') ? name.split(':')[0] === dex : dex === '')).map((name) => ({ name, szDecimals: 2, maxLeverage: 20, marginTableId: 20 }));
  const dexs = [...new Set([...names].filter((n) => n.includes(':')).map((n) => n.split(':')[0]))];
  const ctx = { markPx: '1.0', oraclePx: '1.0', prevDayPx: '1.0', funding: '0.0', openInterest: '1.0', dayBaseVlm: '1.0', dayNtlVlm: '1.0' };
  const answer = (body) => {
    if (body.type === 'perpDexs') return [null, ...dexs.map((name) => ({ name, fullName: name, deployer: '0x1' }))];
    if (body.type === 'metaAndAssetCtxs') { const u = universe(body.dex); return [{ universe: u, marginTables: [] }, u.map(() => ctx)]; }
    return null;
  };
  let socket;
  let opened;
  const isOpen = new Promise((done) => (opened = done));
  const connect = () => {
    socket = { send: (text) => { if (text.includes('"ping"')) socket.onmessage?.({ data: '{"channel":"pong"}' }); }, close() {}, onopen: null, onmessage: null, onclose: null, onerror: null };
    setImmediate(() => { socket.onopen?.(); setImmediate(opened); });
    return socket;
  };
  const books = new Map();
  const prices = new Map();
  let heard = 0;
  const reader = new MarketReader({
    dexs, connect, unpaced: true, clock: () => 1798346230000, warn: () => {},
    fetch: async (_url, init) => ({ ok: true, status: 200, text: async () => JSON.stringify(answer(JSON.parse(init.body))) }),
    events: { onBook: (b) => { heard += 1; books.set(b.coin, b); }, onTrades: () => { heard += 1; }, onPrices: (p) => { heard += 1; prices.set(p.coin, p); }, onAway() {} },
  });
  reader.watch?.([...names]);
  for (const name of names) try { reader.follow?.(name); } catch { /* the reader follows its list by itself */ }
  await isOpen;
  await new Promise((r) => setTimeout(r, 300));
  const from = process.cpuUsage();
  const at = performance.now();
  let out = 0;
  for (let round = 0; round < ROUNDS; round += 1) {
    for (let i = 0; i < messages.length; i += 1) {
      socket.onmessage?.({ data: messages[i] });
      if (i % 40 === 39) await new Promise((r) => setImmediate(r));
      if (i % 600 === 599) out += JSON.stringify([...prices.values()]).length;
    }
  }
  const { user, system } = process.cpuUsage(from);
  const end = createHash('sha256').update(JSON.stringify([...books].sort(), (_, v) => (typeof v === 'bigint' ? String(v) : v instanceof Map ? [...v] : v))).digest('hex').slice(0, 12);
  console.log(JSON.stringify({ cpu: Math.round((user + system) / 1000), system: Math.round(system / 1000), wall: Math.round(performance.now() - at), rss: Math.round(process.memoryUsage().rss / 1e6), heard, names: names.size, out, end }));
  process.exit(0);
}

const file = '/tmp/market-messages.jsonl.gz';
execFileSync('curl', ['-fsSL', '-o', file, RECORDING]);
execFileSync('pnpm', ['exec', 'turbo', 'run', 'build', '--filter=@intafaced/market-reader...'], { stdio: 'inherit' });
const base = ['--max-semi-space-size=2', '--max-old-space-size=384'];
const WAYS = {
  today: base,
  'one-thread cleaner': [...base, '--single-threaded-gc'],
  'no parallel young': [...base, '--no-parallel-scavenge'],
  'one thread for all': [...base, '--single-threaded'],
  'no lazy feedback': [...base, '--no-lazy-feedback-allocation'],
  'small code': [...base, '--optimize-for-size'],
};
for (let turn = 0; turn < 5; turn += 1) {
  for (const [name, flags] of Object.entries(WAYS)) {
    const run = spawnSync(process.execPath, [...flags, import.meta.filename, '--one', file], { encoding: 'utf8' });
    console.log(turn, name.padEnd(20), run.stdout.trim() || run.stderr.slice(-600));
  }
}
