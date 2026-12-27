// Four connections to the real exchange beside each other, each opened a little later: how far apart they are, what a new one sends first, and how often two say
// the same. Public prices only.
import { inflateRawSync } from 'node:zlib';
import { setTimeout as wait } from 'node:timers/promises';
const at = (list, q) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : null; };
const told = (list) => `${list.length}: least ${Math.round(at(list, 0))} p5 ${Math.round(at(list, 0.05))} p50 ${Math.round(at(list, 0.5))} p95 ${Math.round(at(list, 0.95))} most ${Math.round(at(list, 1))}`;
const ask = async (body) => (await fetch('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const coins = [];
for (const dex of ['', 'xyz']) {
  const [{ universe }, ctxs] = await ask({ type: 'metaAndAssetCtxs', dex });
  universe.forEach((u, i) => { if (!u.isDelisted && Number(ctxs[i].openInterest) > 0) coins.push({ name: u.name, volume: Number(ctxs[i].dayNtlVlm) }); });
}
coins.sort((a, b) => b.volume - a.volume);
const busy = coins.slice(0, 22).map((c) => c.name), quiet = coins.slice(-20).map((c) => c.name);
const lines = [];
const open = async (no) => {
  const line = { no, got: [], asked: new Map(), first: new Map(), confirmed: new Map(), marks: new Map() };
  lines.push(line);
  const ws = new WebSocket('wss://api.hyperliquid.xyz/ws');
  line.ws = ws;
  ws.onclose = (e) => console.log(`line ${no} closed ${e.code} ${e.reason}`);
  ws.onerror = () => {};
  ws.onmessage = ({ data }) => {
    const now = performance.now(), { channel, data: d } = JSON.parse(data);
    let key = channel, time = null;
    if (channel === 'subscriptionResponse') { const s = d.subscription; line.confirmed.set(`${s.type}:${s.c ?? s.coin ?? s.dex ?? ''}`, now); return; }
    if (channel === 'l2') { const m = d.s ?? d.u ?? JSON.parse(inflateRawSync(Buffer.from(d.c, 'base64')).toString()); key = `l2:${m.coin ?? m.c}`; time = m.time ?? m.t; line.got.push({ now, key, time, whole: Boolean(d.s) }); }
    else if (channel === 'fastAssetCtxs') { const m = JSON.parse(inflateRawSync(Buffer.from(d, 'base64')).toString()); key = 'fastAssetCtxs:'; for (const [c, r] of Object.entries(m)) if (r.markPx) line.marks.set(c, r.markPx); line.got.push({ now, key, size: Object.keys(m).length, marks: Object.fromEntries(Object.entries(m).filter(([, r]) => r.markPx).map(([c, r]) => [c, r.markPx])), keys: Object.keys(Object.values(m)[0] ?? {}) }); }
    else if (channel === 'assetCtxs') { key = `assetCtxs:${d.dex}`; line.got.push({ now, key, marks: d.ctxs.map((c) => c.markPx).join(), more: Object.keys(d).join() }); }
    else if (channel === 'activeAssetCtx') { key = `activeAssetCtx:${d.coin}`; line.got.push({ now, key, mark: d.ctx.markPx, more: Object.keys(d).join() }); }
    else if (channel === 'trades') { key = `trades:${d[0]?.coin}`; line.got.push({ now, key, tids: d.map((t) => t.tid), oldest: Math.min(...d.map((t) => t.time)), newest: Math.max(...d.map((t) => t.time)), clock: Date.now() }); }
    else return;
    if (!line.first.has(key)) line.first.set(key, line.got.at(-1));
  };
  await new Promise((r) => (ws.onopen = r));
  setInterval(() => ws.readyState === 1 && ws.send('{"method":"ping"}'), 4000);
  const send = (subscription) => { line.asked.set(`${subscription.type}:${subscription.c ?? subscription.coin ?? subscription.dex ?? ''}`, performance.now()); ws.send(JSON.stringify({ method: 'subscribe', subscription })); };
  send({ type: 'assetCtxs', dex: '' }); send({ type: 'assetCtxs', dex: 'xyz' }); send({ type: 'fastAssetCtxs' });
  for (const c of [...busy, ...quiet]) send({ type: 'l2', c });
  for (const coin of [...busy, ...quiet]) { send({ type: 'trades', coin }); send({ type: 'activeAssetCtx', coin }); }
};
for (let no = 0; no < 4; no += 1) { await open(no); await wait(20_000); }
const both = performance.now();
await wait(150_000);
const until = performance.now();
for (const l of lines) l.ws.close();
for (const l of lines) {
  const kinds = {};
  for (const [key, m] of l.first) { const k = key.split(':')[0]; const a = l.asked.get(key); if (a !== undefined) (kinds[k] ??= []).push(m.now - a); }
  console.log(`line ${l.no} first after asking (ms):`, Object.entries(kinds).map(([k, v]) => `${k} ${told(v)}`).join(' | '), `| fast first ${l.first.get('fastAssetCtxs:')?.size} coins, later p50 ${at(l.got.filter((g) => g.key === 'fastAssetCtxs:').slice(1).map((g) => g.size), 0.5)}`);
  const snaps = [...l.first].filter(([k]) => k.startsWith('trades')).map(([, m]) => m);
  console.log(`  first trades: rows ${told(snaps.map((s) => s.tids.length))} | reach back s ${told(snaps.map((s) => (s.clock - s.oldest) / 1000))}`);
}
const f = lines[0].got.filter((g) => g.key === 'fastAssetCtxs:');
console.log('fast every ms', told(f.slice(1).map((g, i) => g.now - f[i].now)), 'fields', f.at(-1)?.keys);
console.log('fields of list', lines[0].first.get('assetCtxs:')?.more, 'own', [...lines[0].first].find(([k]) => k.startsWith('activeAssetCtx'))?.[1].more);
for (let a = 0; a < 4; a += 1) for (let b = a + 1; b < 4; b += 1) {
  const [A, B] = [lines[a], lines[b]];
  const inside = (g) => g.now > both && g.now < until - 3000;
  // The same book time at both.
  const of = (l) => { const m = new Map(); for (const g of l.got) if (g.key.startsWith('l2:') && !m.has(`${g.key} ${g.time}`)) m.set(`${g.key} ${g.time}`, g.now); return m; };
  const [x, y] = [of(A), of(B)];
  const lag = [...x].filter(([k, t]) => t > both && t < until - 3000 && y.has(k)).map(([k, t]) => y.get(k) - t);
  const only = [...x].filter(([k, t]) => t > both && t < until - 3000 && !y.has(k)).length;
  // How far behind the newest time of A is B's, looked at every 100 ms, over all coins (most).
  const walk = (l) => { const s = l.got.filter((g) => g.key.startsWith('l2:')); let i = 0; const m = new Map(); return (t) => { while (i < s.length && s[i].now <= t) { m.set(s[i].key, Math.max(m.get(s[i].key) ?? 0, s[i].time)); i += 1; } return m; }; };
  const [wa, wb] = [walk(A), walk(B)]; const behind = [];
  for (let t = both; t < until - 3000; t += 100) { const [m, n] = [wa(t), wb(t)]; behind.push(Math.max(...[...m].map(([k, v]) => v - (n.get(k) ?? 0)))); }
  // The quick marks: at how many of A's messages do both hold the same, and how long until they do again.
  const marks = [...A.got.filter((g) => g.key === 'fastAssetCtxs:').map((g) => ({ ...g, who: 0 })), ...B.got.filter((g) => g.key === 'fastAssetCtxs:').map((g) => ({ ...g, who: 1 }))].sort((p, q) => p.now - q.now);
  const held = [new Map(), new Map()]; let sameSince = null, same = 0; const apart = []; let apartSince = null;
  const eq = () => { for (const [k, v] of held[0]) if (held[1].has(k) && held[1].get(k) !== v) return false; return true; };
  for (let i = 0; i < marks.length; i += 1) { const g = marks[i]; for (const [k, v] of Object.entries(g.marks)) held[g.who].set(k, v); if (!inside(g)) continue; const now = eq(); const next = marks[i + 1]?.now ?? g.now; if (now) { same += next - g.now; if (apartSince !== null) { apart.push(g.now - apartSince); apartSince = null; } } else apartSince ??= g.now; }
  const own = (l) => { const m = new Map(); for (const g of l.got) if (g.key.startsWith('activeAssetCtx:')) (m.get(g.key) ?? m.set(g.key, []).get(g.key)).push(g); return m; };
  const [oa, ob] = [own(A), own(B)]; let ownSame = 0, ownAll = 0;
  for (const [k, list] of oa) { const other = ob.get(k) ?? []; let j = 0; for (const g of list) { if (!inside(g)) continue; while (j + 1 < other.length && other[j + 1].now <= g.now) j += 1; ownAll += 1; if (other[j]?.mark === g.mark) ownSame += 1; } }
  const tr = (l) => { const m = new Map(); for (const g of l.got) if (g.key.startsWith('trades:')) for (const t of g.tids) if (!m.has(t)) m.set(t, g.now); return m; };
  const [ta, tb] = [tr(A), tr(B)];
  const missed = [...ta].filter(([k, t]) => t > both && t < until - 3000 && !tb.has(k)).length;
  console.log(`pair ${a}-${b}: the same book later on the second by ms ${told(lag)}, times only the first has ${only} | furthest behind of any book, every 100 ms: ${told(behind)} | marks the same ${Math.round((100 * same) / (until - 3000 - both))}% of the time, apart for ms ${told(apart)} | own mark the same ${Math.round((100 * ownSame) / ownAll)}% | trades only the first has ${missed}, later by ${told([...ta].filter(([k, t]) => t > both && t < until - 3000 && tb.has(k)).map(([k, t]) => tb.get(k) - t))}`);
}
process.exit();
