// How fast the exchange takes in the questions of one connection, and how long a book asked for a second after the start waits behind them:
// all at once as today, and with no more than so many on their way.
import { setTimeout as wait } from 'node:timers/promises';
const HOST = 'api.hyperliquid.xyz';
const [meta] = await (await fetch(`https://${HOST}/info`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"type":"metaAndAssetCtxs"}' })).json();
const coins = meta.universe.filter((c) => !c.isDelisted).map((c) => c.name);
console.log('coins', coins.length);
const at = (list, q) => { const s = [...list].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]); };
async function go(most, lateAt) {
  const ws = new WebSocket(`wss://${HOST}/ws`);
  await new Promise((ok) => (ws.onopen = ok));
  const subs = [{ type: 'assetCtxs', dex: '' }, { type: 'fastAssetCtxs' }, ...coins.slice(0, 16).map((c) => ({ type: 'l2', c })), ...coins.slice(0, 150).map((coin) => ({ type: 'activeAssetCtx', coin })), ...coins.map((coin) => ({ type: 'trades', coin })), ...coins.slice(0, 324 - coins.length).map((coin) => ({ type: 'bbo', coin }))];
  const late = coins.slice(40, 44);
  const from = performance.now(); const sent = new Map(); const waits = []; const book = {}; let out = 0; let done = 0; let kinds = {};
  const key = (s) => `${s.type}:${s.c ?? s.coin ?? s.dex ?? ''}`;
  const flush = () => { while (subs.length && out < most) { const s = subs.shift(); sent.set(key(s), performance.now()); out += 1; ws.send(JSON.stringify({ method: 'subscribe', subscription: s })); } };
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data); kinds[m.channel] = (kinds[m.channel] ?? 0) + 1;
    if (m.channel === 'subscriptionResponse') { const k = key(m.data.subscription); if (!sent.has(k)) console.log('unknown', k); waits.push(performance.now() - sent.get(k)); out -= 1; done = performance.now() - from; flush(); }
    if (m.channel === 'l2') { const c = m.data?.s?.coin ?? m.data?.u?.c; if (late.includes(c) && !book[c]) book[c] = Math.round(performance.now() - from); }
    if (m.channel === 'error') console.log('error', JSON.stringify(m.data).slice(0, 200));
  };
  flush();
  const asked = {};
  for (const [i, c] of late.entries()) { await wait(lateAt[i] - (performance.now() - from)); subs.unshift({ type: 'l2', c }); asked[c] = Math.round(performance.now() - from); if (most === Infinity) flush(); else flush(); }
  await wait(12_000);
  ws.close();
  console.log(String(most).padEnd(9), `answered ${waits.length} in ${Math.round(done)} ms, each after p50 ${at(waits, 0.5)} p95 ${at(waits, 0.95)} most ${at(waits, 1)} | a book asked at`, Object.entries(asked).map(([c, t]) => `${t} came after ${book[c] ? book[c] - t : 'never'}`).join(', '), JSON.stringify(kinds));
  await wait(20_000);
}
for (let i = 0; i < 3; i += 1) for (const most of [Infinity, 100, 50, 25, 12]) await go(most, [200, 1000, 2000, 5000]);
