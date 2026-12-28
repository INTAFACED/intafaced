// What the quick prices of the real exchange cover, how far a list's marks are from them, and what a subscription to trades begins with.
import { inflateRawSync } from 'node:zlib';
const URL_ = 'wss://api.hyperliquid.xyz/ws', INFO = 'https://api.hyperliquid.xyz/info';
const names = {}, open = {};
for (const dex of ['', 'xyz']) {
  const [meta, ctxs] = await (await fetch(INFO, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'metaAndAssetCtxs', dex }) })).json();
  names[dex] = meta.universe.map((u) => u.name);
  open[dex] = meta.universe.map((u, i) => !u.isDelisted && Number(ctxs[i].openInterest) > 0);
}
const all = ['', 'xyz'].flatMap((d) => names[d].filter((_, i) => open[d][i]));
const ws = new WebSocket(URL_), t0 = performance.now(), ms = () => Math.round(performance.now() - t0);
const named = new Map(), first = [], at = [], diffs = [], firstSet = new Map(), sub = new Map(), gaps = [];
let lastFast = 0, lists = 0, fastFrames = 0;
ws.onopen = () => {
  const go = (subscription) => ws.send(JSON.stringify({ method: 'subscribe', subscription }));
  go({ type: 'fastAssetCtxs' }); go({ type: 'assetCtxs', dex: '' }); go({ type: 'assetCtxs', dex: 'xyz' });
  all.forEach((coin, i) => setTimeout(() => go({ type: 'trades', coin }), 5_000 + i * 60));
};
setInterval(() => ws.readyState === 1 && ws.send('{"method":"ping"}'), 15_000);
ws.onclose = () => console.log('closed', ms());
ws.onmessage = ({ data }) => {
  const m = JSON.parse(data), now = performance.now();
  if (m.channel === 'fastAssetCtxs') {
    fastFrames += 1;
    let d; try { d = JSON.parse(inflateRawSync(Buffer.from(typeof m.data === 'string' ? m.data : m.data.data ?? '', 'base64'))); } catch (e) { if (fastFrames < 4) console.log('frame?', String(data).slice(0, 200), String(e)); return; }
    d = d.ctxs ?? d;
    if (first.length < 4) { first.push(1); const k = Object.keys(d); console.log('fast frame', ms(), k.length, 'coins,', k.filter((x) => x.startsWith('xyz:')).length, 'xyz, of ours', all.filter((c) => c in d).length, 'of', all.length, JSON.stringify(d[k[0]])); }
    if (lastFast) gaps.push(now - lastFast); lastFast = now;
    for (const [c, r] of Object.entries(d)) if (typeof r?.markPx === 'string') named.set(c, { px: Number(r.markPx), at: now });
  } else if (m.channel === 'assetCtxs') {
    const { dex, ctxs } = m.data; lists += 1;
    if (lists < 5) console.log('list', JSON.stringify(dex), ms(), ctxs.length, 'names', names[dex]?.length, 'named so far', named.size);
    ctxs.forEach((c, i) => { const n = names[dex][i]; if (!open[dex][i]) return; const q = named.get(n); if (q) diffs.push([n, Math.abs(Number(c.markPx) / q.px - 1), now - q.at, ms()]); else diffs.push([n, null]); });
  } else if (m.channel === 'subscriptionResponse' && m.data.subscription?.type === 'trades') sub.set(m.data.subscription.coin, now);
  else if (m.channel === 'trades') {
    const c = m.data[0]?.coin; if (!c) return void console.log('empty set', ms());
    if (!firstSet.has(c)) firstSet.set(c, { n: m.data.length, after: Math.round(now - (sub.get(c) ?? NaN)), span: Math.max(...m.data.map((t) => t.time)) - Math.min(...m.data.map((t) => t.time)), age: Date.now() - Math.max(...m.data.map((t) => t.time)) });
  }
};
setTimeout(() => {
  const q = (l, p) => [...l].sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * p))];
  const have = diffs.filter((d) => d[1] !== null), v = have.map((d) => d[1]);
  console.log('lists', lists, 'compared', have.length, 'without a named mark', diffs.length - have.length, [...new Set(diffs.filter((d) => d[1] === null).map((d) => d[0]))].slice(0, 20).join(' '));
  console.log('equal', v.filter((x) => x === 0).length, 'p50', q(v, .5), 'p99', q(v, .99), 'p999', q(v, .999), 'most', q(v, 1), '| over 0.2%', v.filter((x) => x > .002).length, '0.5%', v.filter((x) => x > .005).length, '1%', v.filter((x) => x > .01).length);
  console.log('widest', JSON.stringify(have.sort((a, b) => b[1] - a[1]).slice(0, 12)));
  const ages = have.map((d) => d[2]); console.log('age of the named mark p50', q(ages, .5), 'p99', q(ages, .99), 'most', q(ages, 1), '| old ones (>30 s) differ at most', q(have.filter((d) => d[2] > 30000).map((d) => d[1]).concat(0), 1));
  console.log('fast frames', fastFrames, 'gap p50', q(gaps, .5), 'p99', q(gaps, .99), 'most', q(gaps, 1));
  const f = [...firstSet.values()];
  console.log('first sets', f.length, 'of', all.length, 'none for', all.filter((c) => !firstSet.has(c)).slice(0, 10).join(' '), '| length p0/50/100', q(f.map((x) => x.n), 0), q(f.map((x) => x.n), .5), q(f.map((x) => x.n), 1), '| under 5:', f.filter((x) => x.n < 5).length, '| after the answer most', q(f.map((x) => x.after), 1), 'least', q(f.map((x) => x.after), 0), '| age of the newest p50', q(f.map((x) => x.age), .5));
  process.exit(0);
}, Number(process.argv[2] ?? 10) * 60_000);
