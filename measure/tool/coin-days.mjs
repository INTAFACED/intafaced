// What each coin traded between on every day, for the coins that lay on the saved accounts. Public candles of the exchange, read once for each coin.
//   node coin-days.mjs <run>      MINUTES_COINS: how long at most. COINS_PER_MIN: what it may spend of the 1,200 a minute.
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const run = path.resolve(process.argv[2]);
const until = Date.now() + Number(process.env.MINUTES_COINS ?? 12) * 60_000;
const perMinute = Number(process.env.COINS_PER_MIN ?? 380);
const meta = JSON.parse(fs.readFileSync(path.join(run, 'meta', 'market-meta.json'), 'utf8'));
const pairOf = new Map();
for (const { name, tokens } of meta.spotMeta.universe) if (tokens[1] === 0 && !pairOf.has(tokens[0])) pairOf.set(tokens[0], name);
const tokenOf = new Map(meta.spotMeta.tokens.map((one) => [one.name, one.index]));
const tokensOf = new Map(meta.spotMeta.universe.map((one) => [one.name, one.tokens]));

const asked = new Map();
for (const file of fs.readdirSync(path.join(run, 'accounts')).filter((one) => /^[0-9a-f]{16}\.json$/.test(one))) {
  const { ws, rest } = JSON.parse(fs.readFileSync(path.join(run, 'accounts', file), 'utf8'));
  const mine = new Set();
  for (const one of (rest?.spotClearinghouseState ?? ws?.spotState?.spotState)?.balances ?? [])
    if (Number(one.total) !== 0) mine.add(one.token);
  for (const one of Array.isArray(rest?.userFillsByTime) ? rest.userFillsByTime : (ws?.userFills?.fills ?? []))
    for (const token of tokensOf.get(one.coin) ?? []) mine.add(token);
  const moves = Array.isArray(rest?.userNonFundingLedgerUpdates)
    ? rest.userNonFundingLedgerUpdates
    : (ws?.userNonFundingLedgerUpdates?.nonFundingLedgerUpdates ?? []);
  for (const { delta } of moves) mine.add(tokenOf.get(delta.token));
  for (const token of mine) if (pairOf.has(token)) asked.set(token, (asked.get(token) ?? 0) + 1);
}
const days = {};
const order = [...asked].sort((a, b) => b[1] - a[1]).map(([token]) => token);
for (const token of order) {
  if (Date.now() > until) break;
  const began = Date.now();
  const req = { coin: pairOf.get(token), interval: '1d', startTime: 0, endTime: Date.now() };
  const answer = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'candleSnapshot', req }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null);
  if (!answer?.ok) {
    await sleep(answer?.status === 429 ? 30_000 : 2000);
    continue;
  }
  const rows = await answer.json();
  days[token] = rows.map((one) => [one.t, one.T, one.o, one.h, one.l, one.c]);
  // External: a request weighs 20, and one more for every sixty candles.
  await sleep(Math.max(0, ((20 + rows.length / 60) / perMinute) * 60_000 - (Date.now() - began)));
}
fs.writeFileSync(path.join(run, 'meta', 'coin-days.json'), JSON.stringify(days));
console.log(`coins that lay on them ${order.length}, with their days ${Object.keys(days).length}`);
