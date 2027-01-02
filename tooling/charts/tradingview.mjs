#!/usr/bin/env node
/**
 * Renews the table behind "Open in TradingView": which market of Hyperliquid stands under which name at TradingView.
 *
 *   node tooling/charts/tradingview.mjs            reads, says what changed, writes the table
 *   node tooling/charts/tradingview.mjs --only BTC,xyz:GOLD,HYPE-USDC   reads these alone and writes nothing
 *
 * Nothing is guessed. A name counts when TradingView's public page for it (`/symbols/<name>/?exchange=<exchange>`) says that very name, and the
 * price the day opened at there is, to the last digit, the one Hyperliquid itself gives for that day. Everything else gets no link.
 *
 * It reads one page every five seconds, without an account and under its own name: about twelve minutes. Their robots.txt allows these pages and refuses
 * `/chart/` and the whole symbol search, so neither is read here. If they ever refuse these too (403, 429), it stops and writes nothing.
 * Read are the markets that traded a million dollars in the last day, the ones already in the table, and the ones named in `ALWAYS`.
 */
import { writeFileSync } from 'node:fs';
import { EXCHANGES, FUTURES, SPOT } from '../../apps/customer/src/next/base/tradingview-markets.ts';

const TABLE = new URL('../../apps/customer/src/next/base/tradingview-markets.ts', import.meta.url);
const EVERY_MS = 5_000;
const ENOUGH = 1_000_000;
/** Coins counted in thousands, coins that were renamed, and what isn't a coin. They are asked however little they trade. */
const ALWAYS =
  `kPEPE kSHIB kBONK kLUNC kFLOKI kNEIRO RENDER POL S SKY GRAM A PAXG xyz:GOLD xyz:SILVER xyz:COPPER xyz:PLATINUM xyz:PALLADIUM xyz:CL xyz:BRENTOIL
  xyz:NATGAS xyz:STX STX xyz:TSLA xyz:AAPL xyz:SP500 xyz:JP225 xyz:EUR xyz:JPY PURR-USDC HYPE-USDC UBTC-USDC UETH-USDC USOL-USDC`.split(
    /\s+/,
  );

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function hyperliquid(body) {
  const r = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`Hyperliquid answered ${r.status}`);
  return r.json();
}
/** Every market open now: `key` is what the table calls it, `coin` what Hyperliquid does. `dex` is the list it stands on, "xyz:" or its own. */
async function markets() {
  const out = [];
  for (const dex of Object.keys(EXCHANGES)) {
    const [{ universe }, now] = await hyperliquid({ type: 'metaAndAssetCtxs', ...(dex ? { dex: dex.slice(0, -1) } : {}) });
    universe.forEach((m, i) => {
      if (!m.isDelisted) out.push({ key: m.name, coin: m.name, dex, traded: Number(now[i].dayNtlVlm) });
    });
  }
  const [{ universe, tokens }, now] = await hyperliquid({ type: 'spotMetaAndAssetCtxs' });
  const name = new Map(tokens.map((t) => [t.index, t.name]));
  const day = new Map(now.map((x) => [x.coin, Number(x.dayNtlVlm)]));
  // Two coins may share a name. The app gives the plain one to the exchange's own, then to the older (`packages/venue-hyperliquid/src/core.ts`).
  const seen = new Set();
  for (const u of [...universe].sort((a, b) => Number(b.isCanonical) - Number(a.isCanonical) || a.index - b.index)) {
    const key = u.tokens.map((t) => name.get(t)).join('-');
    if (!seen.has(key)) out.push({ key, coin: u.name, dex: '', spot: true, traded: day.get(u.name) ?? 0 });
    seen.add(key);
  }
  return out;
}
/** The names to ask for. A spot coin that Unit brought (UBTC) may stand there with its U or without. */
function names({ key, spot }) {
  if (!spot) return [`${key.split(':').pop().toUpperCase()}USDC.P`];
  const [base, quote] = key.toUpperCase().split('-');
  return [base + quote, ...(/^U[A-Z]/.test(base) ? [base.slice(1) + quote] : [])];
}
const same = (a, b) => a !== undefined && b !== undefined && a.replace(/\.?0+$/, '') === b.replace(/\.?0+$/, '');
/** A whole number keeps its zeros: "3580" isn't "358". */
const digits = (x) => (x === undefined ? undefined : x.includes('.') ? x : `${x}.0`);

async function ask(market, name) {
  const exchange = EXCHANGES[market.dex];
  const r = await fetch(`https://www.tradingview.com/symbols/${name}/?exchange=${exchange}`, {
    redirect: 'manual',
    headers: { 'user-agent': 'symbol-table-check/1.0' },
  });
  if (r.status === 403 || r.status === 429) throw new Error(`TradingView refuses this (${r.status}). Nothing was written.`);
  if (r.status !== 200) return { no: `no page (${r.status})` };
  const page = await r.text();
  const symbol = /"resolved_symbol":"([^"]+)"/.exec(page)?.[1];
  if (symbol !== `${exchange}:${name}`) return { no: `the page is of ${symbol ?? 'nothing'}` };
  const bar = /"daily_bar":(\{[^}]*\})/.exec(page);
  if (!bar) return { no: 'the page has no price' };
  const { open, time } = JSON.parse(bar[1]);
  const at = Number(time) * 1000;
  const candles = await hyperliquid({ type: 'candleSnapshot', req: { coin: market.coin, interval: '1d', startTime: at, endTime: at } });
  const ours = candles.find((c) => c.t === at)?.o;
  return same(digits(open), digits(ours)) ? { symbol, open } : { no: `opened at ${open} there, ${ours ?? 'unknown'} here` };
}

/** The table as it stands in the app. */
function written(found) {
  const futures = [...found.keys()].filter((key) => !key.includes('-')).sort(),
    spot = [...found].filter(([key]) => key.includes('-')).sort(),
    lists = Object.entries(EXCHANGES).map(([list, name]) => `${/^\w+$/.test(list) ? list : `'${list}'`}: '${name}'`);
  return `/**
 * Made by \`node tooling/charts/tradingview.mjs\` on ${new Date().toISOString().slice(0, 10)}. Never by hand: run it again, it takes some twelve minutes.
 * Each of these was found on TradingView's own public page under this very name, and opened that day at the same price as at Hyperliquid.
 */
/** Their name for each list of Hyperliquid's. */
export const EXCHANGES: Readonly<Record<string, string>> = { ${lists.join(', ')} };
/** Futures. There each is called by its coin in capitals and \`USDC.P\`: kPEPE is KPEPEUSDC.P. */
export const FUTURES =
  '${futures.join(' ')}';
/** Coins to own: our market, then their name for it. */
export const SPOT =
  '${spot.map(([key, symbol]) => `${key}=${symbol.split(':')[1]}`).join(' ')}';
`;
}

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',') : null;
const before = new Set([...FUTURES.split(' '), ...SPOT.split(' ').map((pair) => pair.split('=')[0])]);
const all = await markets();
const asked = all.filter((m) => (only ? only.includes(m.key) : m.traded >= ENOUGH || before.has(m.key) || ALWAYS.includes(m.key)));
console.log(`${asked.length} of ${all.length} open markets`);
const found = new Map();
for (const m of asked) {
  let last;
  for (const name of names(m)) {
    const began = Date.now();
    last = await ask(m, name);
    console.log(`${m.key}\t${last.symbol ?? '-'}\t${last.no ?? `opened at ${last.open} on both`}`);
    await wait(Math.max(0, EVERY_MS - (Date.now() - began)));
    if (last.symbol) break;
  }
  if (last.symbol) found.set(m.key, last.symbol);
}
console.log(`\n${found.size} have a sure counterpart, ${asked.length - found.size} don't.`);
for (const [key, symbol] of found) if (!before.has(key)) console.log(`new: ${key} ${symbol}`);
for (const key of before) if (!only && !found.has(key)) console.log(`gone: ${key}`);
if (!only) writeFileSync(TABLE, written(found));
