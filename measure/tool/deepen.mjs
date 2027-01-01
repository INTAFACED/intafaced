// Second pass: reads the whole trade and funding history of the last weeks for accounts that `collect.mjs` saved, up to the moment
// they were saved. Public data, read only. Logs counts, never an address.   node deepen.mjs <folder of a run> [minutes it may take]
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const DIR = path.join(path.resolve(process.argv[2]), 'accounts');
const UNTIL = Date.now() + Number(process.argv[3] || 60) * 60_000;
const DAYS = Number(process.env.DAYS || 40);
const PER_MIN = Number(process.env.WEIGHT_PER_MIN || 150); // of the 1,200 that one internet address may spend
const MOST_PAGES = { userFillsByTime: 3, userFunding: 10, userTwapSliceFillsByTime: 3 };
const PAGE = { userFillsByTime: 2000, userFunding: 500, userTwapSliceFillsByTime: 2000 };
const spent = [];
let total = 0;
let slowed = 0;
async function ask(body) {
  for (let turn = 0; turn < 4; turn++) {
    for (;;) {
      while (spent.length && Date.now() - spent[0].at > 61_000) spent.shift();
      if (spent.reduce((n, e) => n + e.w, 0) + 20 <= PER_MIN) break;
      await sleep(500);
    }
    const mine = { at: Date.now(), w: 20 };
    spent.push(mine);
    const res = await fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    }).catch(() => null);
    if (res?.status === 429) {
      slowed++;
      await sleep(60_000);
      continue;
    }
    if (!res?.ok) {
      await sleep(2_000);
      continue;
    }
    const rows = await res.json();
    if (!Array.isArray(rows)) return null;
    mine.w += Math.ceil(rows.length / 20); // every twenty rows cost one more
    total += mine.w;
    return rows;
  }
  return null;
}
/** Every row of the time, or null when it can't all be had. */
async function every(type, user, from, to) {
  const all = new Map();
  let start = from;
  for (let page = 0; page < MOST_PAGES[type]; page++) {
    const rows = await ask({ type, user, startTime: start, endTime: to });
    if (rows === null) return null;
    for (const r of rows) {
      const one = r.fill ?? r;
      all.set(type === 'userFunding' ? `${r.time}:${r.delta.coin}` : `${one.time}:${one.coin}:${one.tid}`, r);
    }
    if (rows.length < PAGE[type]) return [...all.values()];
    const last = Math.max(...rows.map((r) => (r.fill ?? r).time));
    if (last <= start) return null;
    start = last;
  }
  return null;
}
const tried = new Set();
let [done, tooMuch, failed, short] = [0, 0, 0, 0];
/** How many rows a day it makes, by its newest ones. The quiet ones come first: they cost least, so most accounts become whole. */
const busy = (r) => {
  const one = (rows) =>
    rows.length < 30 ? 0 : (rows.length * 86_400_000) / Math.max(1, r.wsFinishedAtMs - Math.min(...rows.map((x) => (x.fill ?? x).time)));
  return one(r.ws.userFills?.fills ?? []) + one(r.ws.userFundings?.fundings ?? []);
};
for (;;) {
  const next = fs
    .readdirSync(DIR)
    .filter((f) => f.endsWith('.json') && !tried.has(f))
    .map((f) => ({ f, r: JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')) }))
    .map(({ f, r }) => ({ f, cost: busy(r) }))
    .sort((a, b) => a.cost - b.cost);
  if (Date.now() > UNTIL) break;
  if (!next.length) {
    if (fs.existsSync(path.join(DIR, '..', 'collected'))) break;
    await sleep(20_000);
    continue;
  }
  for (const { f } of next.slice(0, 60)) {
    const r = JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8'));
    if (Date.now() > UNTIL) break;
    tried.add(f);
    // Without a trade there is nothing to follow, and what is short enough is already whole.
    if (r.rest.deep || !(r.ws.userFills?.fills ?? []).length) continue;
    const to = r.wsFinishedAtMs;
    const day = 86_400_000;
    // How far back the pages reach is told by the newest rows: somebody who trades all day would fill them in hours.
    const reach = (rows, most) =>
      rows.length < 30 ? DAYS : ((to - Math.min(...rows.map((x) => (x.fill ?? x).time))) / day / rows.length) * most;
    const days = Math.min(DAYS, reach(r.ws.userFills.fills, 3_500), reach(r.ws.userFundings?.fundings ?? [], 3_500));
    // After about twelve days the exchange merges funding by the day. Less than that tells nothing new.
    if (days < 15) {
      short++;
      continue;
    }
    const from = Math.floor((to - days * day) / day) * day;
    try {
      const fills = await every('userFillsByTime', r.address, from, to);
      const slices =
        fills && (r.ws.userTwapSliceFills?.twapSliceFills?.length ? await every('userTwapSliceFillsByTime', r.address, from, to) : []);
      const funding = slices && (await every('userFunding', r.address, from, to));
      if (!funding) {
        tooMuch++;
        continue;
      }
      Object.assign(r.rest, { userFillsByTime: fills, userTwapSliceFills: slices, userFunding: funding, deep: { from, to } });
      const file = path.join(DIR, f);
      fs.writeFileSync(`${file}.part`, JSON.stringify(r), { mode: 0o600 });
      fs.renameSync(`${file}.part`, file);
      done++;
    } catch {
      failed++;
    }
    if ((done + tooMuch + failed) % 10 === 0)
      console.log(
        `[deep] whole ${done}, too long to read whole ${tooMuch}, too busy ${short}, failed ${failed}, weight ${total}, slowed down ${slowed}`,
      );
  }
}
console.log(
  `[deep] finished: whole ${done}, too long to read whole ${tooMuch}, too busy ${short}, failed ${failed}, weight ${total}, slowed down ${slowed}`,
);
