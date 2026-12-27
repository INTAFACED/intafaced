// How long the real exchange leaves one connection open: by the clock or by what went over it? Each machine holds several at once, from a full one to
// one that hears almost nothing, and says of each how it ended. Public prices only. long-line.mjs <machine> <out file> <minutes>
import fs from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
const [machine, out, minutes] = [process.argv[2], process.argv[3], Number(process.argv[4])];
const began = Date.now();
const say = (line) => fs.appendFileSync(out, `${new Date().toISOString()} ${JSON.stringify(line)}\n`);
process.on('uncaughtException', (e) => say({ wrong: String(e?.stack ?? e).slice(0, 500) }));
const HOST = 'api.hyperliquid.xyz';
const ask = async (host, body) => {
  for (let go = 1; ; go += 1) {
    const res = await fetch(`https://${host}/info`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    if (res?.ok) return res.json();
    if (go === 5) throw new Error(`${body.type} ${res?.status}`);
    await wait(10_000 * go);
  }
};
const coins = [];
for (const dex of ['', 'xyz']) {
  const [{ universe }, ctxs] = await ask(HOST, { type: 'metaAndAssetCtxs', dex });
  universe.forEach((u, i) => { if (!u.isDelisted && Number(ctxs[i].openInterest) > 0) coins.push({ name: u.name, volume: Number(ctxs[i].dayNtlVlm) }); });
}
coins.sort((a, b) => b.volume - a.volume);
const names = coins.map((c) => c.name);
const lists = [{ type: 'assetCtxs', dex: '' }, { type: 'assetCtxs', dex: 'xyz' }, { type: 'fastAssetCtxs' }];
const books = (n) => names.slice(0, n).map((c) => ({ type: 'l2', c }));
const trades = (n) => names.slice(0, n).map((coin) => ({ type: 'trades', coin }));
const own = (n) => names.slice(0, n).map((coin) => ({ type: 'activeAssetCtx', coin }));
const SETS = {
  a: { main: [...lists, ...books(400), ...own(150), ...trades(400)], lists, oneBook: books(1) },
  b: { needed1: [...lists, ...books(22), ...own(150), ...trades(400)], needed2: [...lists, ...books(22), ...own(150), ...trades(400)], quiet: trades(400).slice(-1) },
  c: { most: [...books(330), ...names.slice(0, 330).map((coin) => ({ type: 'bbo', coin })), ...names.slice(0, 330).map((coin) => ({ type: 'l2Book', coin }))] },
};
const lines = Object.entries(SETS[machine]).map(([name, wants]) => ({ name, host: HOST, wants }));
if (machine === 'b') lines.push({ name: 'testnet', host: 'api.hyperliquid-testnet.xyz', wants: [{ type: 'allMids' }, { type: 'l2Book', coin: 'BTC' }, { type: 'trades', coin: 'BTC' }, { type: 'userFills', user: '0x0000000000000000000000000000000000000001' }] });
const stats = new Map();
const hold = async (line) => {
  for (let no = 1; ; no += 1) {
    const s = { line: line.name, no, openedAt: null, messages: 0, bytes: 0, confirmed: 0, refused: 0, lastMs: 0, firstRefusal: null };
    stats.set(line.name, s);
    const ws = new WebSocket(`wss://${line.host}/ws`);
    const over = new Promise((done) => {
      ws.onclose = (e) => done({ code: e.code, reason: e.reason, clean: e.wasClean });
      ws.onerror = (e) => { s.error = String(e?.message ?? e?.error?.message ?? 'error').slice(0, 200); };
    });
    let pinger;
    ws.onmessage = ({ data }) => {
      s.messages += 1; s.bytes += data.length; s.lastMs = Date.now();
      if (data.startsWith('{"channel":"subscriptionResponse"')) s.confirmed += 1;
      else if (data.startsWith('{"channel":"error"')) { s.refused += 1; s.firstRefusal ??= data.slice(0, 200); }
    };
    ws.onopen = async () => {
      s.openedAt = Date.now();
      pinger = setInterval(() => ws.readyState === 1 && ws.send('{"method":"ping"}'), 4_000);
      for (const subscription of line.wants) {
        if (ws.readyState !== 1) return;
        ws.send(JSON.stringify({ method: 'subscribe', subscription }));
        await wait(60);
      }
    };
    const end = await over;
    clearInterval(pinger);
    const age = s.openedAt === null ? 0 : (Date.now() - s.openedAt) / 60_000;
    say({ ended: line.name, no, afterMin: Math.round(age * 100) / 100, messages: s.messages, MB: Math.round(s.bytes / 1e6), confirmed: s.confirmed, refused: s.refused, firstRefusal: s.firstRefusal, silentMs: Date.now() - s.lastMs, error: s.error, ...end });
    await wait(age < 1 ? 60_000 : 5_000);
  }
};
say({ machine, coins: names.length, lines: lines.map((l) => [l.name, l.wants.length]) });
lines.forEach(async (line, at) => { await wait(at * 65_000); void hold(line); });
setInterval(() => say([...stats.values()].map((s) => ({ line: s.line, no: s.no, min: s.openedAt && Math.round((Date.now() - s.openedAt) / 60_000), messages: s.messages, MB: Math.round(s.bytes / 1e6), confirmed: s.confirmed, refused: s.refused }))), 600_000);
setTimeout(() => { say('over'); process.exit(); }, minutes * 60_000 - (Date.now() - began));
