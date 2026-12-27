// A book that is left and asked for again at once, on the real exchange: what comes in between, in which order the exchange confirms, and whether a
// book's own time tells the old one from the new one.
import { setTimeout as wait } from 'node:timers/promises';
import { inflateRawSync } from 'node:zlib';
const HOST = 'api.hyperliquid.xyz';
const metaOf = async (dex) => (await (await fetch(`https://${HOST}/info`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'metaAndAssetCtxs', ...(dex ? { dex } : {}) }) })).json());
const names = async (dex) => { const [meta, ctxs] = await metaOf(dex); return meta.universe.map((c, i) => [c, Number(ctxs[i].dayNtlVlm)]).filter(([c]) => !c.isDelisted).sort((a, b) => b[1] - a[1]).map(([c]) => c.name); };
const [own, xyz] = [await names(''), await names('xyz')];
// The busiest and the quietest of both lists.
const coins = [...own.slice(0, 60), ...own.slice(-60), ...xyz.slice(0, 30), ...xyz.slice(-30)];
const at = (list, q) => { const s = [...list].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]) : null; };
const told = (list) => `${list.length}: least ${at(list, 0)} p5 ${at(list, 0.05)} p50 ${at(list, 0.5)} p95 ${at(list, 0.95)} most ${at(list, 1)}`;
const ws = new WebSocket(`wss://${HOST}/ws`);
await new Promise((ok) => (ws.onopen = ok));
let log = new Map(); let delay = Infinity; const errors = [];
const note = (coin, what) => { if (!log.has(coin)) log.set(coin, []); log.get(coin).push({ at: Date.now(), ...what }); };
ws.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.channel === 'subscriptionResponse') note(m.data.subscription.c ?? m.data.subscription.coin, { ok: m.data.method });
  else if (m.channel === 'error') errors.push(JSON.stringify(m.data).slice(0, 160));
  else if (m.channel === 'l2') {
    const u = m.data.s ? null : m.data.u ?? JSON.parse(inflateRawSync(Buffer.from(m.data.c, 'base64')).toString());
    const time = m.data.s ? m.data.s.time : u.t;
    delay = Math.min(delay, Date.now() - time);
    note(m.data.s ? m.data.s.coin : u.c, { l2: m.data.s ? 'whole' : 'change', time });
  }
};
const send = (method, c) => { note(c, { sent: method }); ws.send(JSON.stringify({ method, subscription: { type: 'l2', c } })); };
const ping = setInterval(() => ws.send('{"method":"ping"}'), 10_000);
async function round(name, moves, gap) {
  log = new Map(); errors.length = 0;
  for (const c of coins) { for (const [i, move] of moves.entries()) { if (i && gap) await wait(gap); send(move, c); } await wait(45); }
  await wait(4_000);
  const say = { unconfirmed: 0, oldAfterItsEnd: [], wholeBeforeConfirmed: 0, noWhole: [], wholes: {}, stampAfterAsked: [], oldStampAfterAsked: [], lateWholeMs: [], orderKinds: {} };
  for (const c of coins) {
    const l = log.get(c) ?? [];
    const lastAsk = l.findLastIndex((x) => x.sent === 'subscribe');
    const asked = l[lastAsk].at;
    const subs = moves.filter((m) => m === 'subscribe').length, ends = moves.length - subs;
    const confirmed = (m) => l.filter((x) => x.ok === m).length;
    if (confirmed('subscribe') !== subs || confirmed('unsubscribe') !== ends) say.unconfirmed += 1;
    const end = ends ? l.findLastIndex((x) => x.ok === 'unsubscribe') : -1;
    const taken = l.findLastIndex((x) => x.ok === 'subscribe');
    const after = l.slice(end + 1);
    const between = l.slice(end + 1, taken).filter((x) => x.l2);
    if (end >= 0 && between.length) say.oldAfterItsEnd.push(`${c} ${between.map((x) => `${x.l2} ${x.time - asked}`).join(' ')}`);
    const whole = after.find((x) => x.l2 === 'whole');
    const n = l.filter((x) => x.l2 === 'whole').length; say.wholes[n] = (say.wholes[n] ?? 0) + 1;
    if (!whole) say.noWhole.push(c); else { say.stampAfterAsked.push(whole.time - asked); say.lateWholeMs.push(whole.at - asked); }
    for (const x of l.slice(lastAsk, end >= 0 ? end : lastAsk)) if (x.l2 === 'whole') say.oldStampAfterAsked.push(x.time - asked);
    const kind = l.filter((x) => !x.sent && x.l2 !== 'change').map((x) => (x.ok ? (x.ok === 'subscribe' ? 'S' : 'U') : 'W')).join(''); say.orderKinds[kind] = (say.orderKinds[kind] ?? 0) + 1;
  }
  console.log(`\n== ${name}`);
  console.log('order of the answers (S asked for, U left, W a whole book)', JSON.stringify(say.orderKinds), '| not all confirmed', say.unconfirmed, '| wholes each', JSON.stringify(say.wholes), '| none', say.noWhole.join(' ') || '-');
  console.log('the new book\'s own time, less when it was asked for:', told(say.stampAfterAsked), '| it came after', told(say.lateWholeMs));
  console.log('an old whole book that came after the new question, its own time less that:', told(say.oldStampAfterAsked), '| books between the confirmed end and the confirmed start', say.oldAfterItsEnd.length, say.oldAfterItsEnd.slice(0, 5).join(' ; '));
  console.log('errors', errors.length, errors.slice(0, 3).join(' '), '| shortest way of a message by both clocks', delay, 'ms');
}
await round('first time', ['subscribe']);
for (let i = 0; i < 3; i += 1) await round('left and asked for again at once', ['unsubscribe', 'subscribe']);
for (let i = 0; i < 3; i += 1) await round('left, asked, left and asked again at once', ['unsubscribe', 'subscribe', 'unsubscribe', 'subscribe']);
for (let i = 0; i < 2; i += 1) await round('the same, 40 ms apart', ['unsubscribe', 'subscribe', 'unsubscribe', 'subscribe'], 40);
await round('asked for twice', ['subscribe']);
clearInterval(ping); ws.close(); process.exit(0);
