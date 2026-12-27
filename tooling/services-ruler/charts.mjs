// Ten charts asked for the moment the set says it has started: of a copy that keeps nothing yet, and of one that starts again. Which ones come, how
// late, and what is said about the others.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
const COINS = ['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE', 'BNB', 'LINK', 'SUI', 'AAVE'];
const filesUnder = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)]));

export async function charts({ stack, say, wait, result, save, bearer, fresh, PORTS, STATE }) {
  const ask = (route) => new Promise((done) => {
    const from = performance.now();
    const req = http.request({ host: '127.0.0.1', port: PORTS.edge, path: route, headers: { accept: '*/*', authorization: bearer() } }, (res) => {
      let text = '';
      res.on('data', (d) => (text += d)).on('end', () => {
        let said = null;
        try { const b = JSON.parse(text); said = res.statusCode === 200 ? { bars: b.value?.length ?? b.data?.value?.length ?? null, until: b.reportedAt ?? null } : (b.error?.detail ?? b.detail ?? b.message ?? b.error?.message ?? text.slice(0, 200)); } catch { said = text.slice(0, 200); }
        done({ status: res.statusCode, ms: Math.round(performance.now() - from), retry: res.headers['retry-after'] ?? null, said });
      });
    });
    req.on('error', (e) => done({ status: 0, ms: Math.round(performance.now() - from), said: String(e.code) }));
    req.setTimeout(30_000, () => req.destroy());
    req.end();
  });
  const keptFile = () => filesUnder(STATE).filter((f) => /real-candles\.sqlite/.test(f));
  result.charts = [];
  const round = async (kind, door) => {
    await fresh();
    await stack(['stop']);
    if (kind === 'keeps nothing') for (const f of keptFile()) fs.rmSync(f, { force: true });
    await wait(61_000); // what the last one asked at the exchange counts for a minute
    await stack(['start', '--no-admin']);
    const got = [];
    const each = async (symbol, i) => {
      if (door.gap) await wait(i * door.gap);
      got.push({ symbol, ...(await ask(`${door.path}?symbol=${encodeURIComponent(`${symbol}-PERP`)}&interval=${door.interval}&limit=${door.limit}`)) });
    };
    await Promise.all(COINS.map(each));
    const row = { kind, door: door.name, came: got.filter((g) => g.status === 200).length, got };
    result.charts.push(row);
    say(`${kind.padEnd(14)} ${door.name.padEnd(28)} ${row.came} of 10 came, slowest ${Math.max(...got.map((g) => g.ms))} ms`, got.filter((g) => g.status !== 200).map((g) => `${g.symbol} ${g.status} after ${g.ms} ms, again in ${g.retry} s: ${JSON.stringify(g.said).slice(0, 160)}`).join(' | '), '| bars', got.filter((g) => g.status === 200).map((g) => g.said.bars).join(' '));
    save();
    return row;
  };
  const doors = [
    { name: 'signed in, all at once', path: '/api/v1/venue/candles', interval: '15m', limit: 500, gap: 0 },
    { name: 'signed in, every half second', path: '/api/v1/venue/candles', interval: '15m', limit: 500, gap: 500 },
    { name: 'a visitor, all at once', path: '/api/v1/venue/chart-candles', interval: '15m', limit: 500, gap: 0 },
  ];
  for (let go = 0; go < 3; go += 1) for (const door of doors) for (const kind of ['keeps nothing', 'starts again']) await round(kind, door);
}
