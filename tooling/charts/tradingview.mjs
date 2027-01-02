#!/usr/bin/env node
/**
 * Renews the table behind "Open in TradingView": which market of Hyperliquid stands under which name at TradingView.
 *
 *   node tooling/charts/tradingview.mjs                    the markets of the table again, and writes it: about twelve minutes
 *   node tooling/charts/tradingview.mjs --also BLUR,xyz:HIMS     and these beside them
 *   node tooling/charts/tradingview.mjs --all              every future that is open now: about half an hour
 *   node tooling/charts/tradingview.mjs --only BTC,xyz:GOLD      these alone, and writes nothing
 *
 * It needs the packages built once (`pnpm check` does that). Nothing is guessed. A future counts when TradingView's public page for it
 * (`/symbols/<name>/?exchange=<exchange>`) says that very name, and the price the day opened at there is, to the last digit, the one Hyperliquid
 * itself gives for that day. Everything else gets no link.
 *
 * Coins to own were proven the same way on 2 January 2027. `market-reader`, our one door to public prices, doesn't read them, so a renewal only
 * sees that their page is still there, and adds none.
 *
 * It reads one page every five seconds, without an account. Their robots.txt allows these pages and refuses `/chart/` and the whole symbol search,
 * so neither is read here. If they ever refuse these too (403, 429), it stops and writes nothing.
 */
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
import { EXCHANGES, FUTURES, SPOT } from '../../apps/customer/src/next/base/tradingview-markets.ts';

/** By its own entry. The practice exchange has it among its packages, and this folder is no package. */
const { MarketReader } = createRequire(new URL('../../packages/venue-practice/package.json', import.meta.url))('@intafaced/market-reader');
const TABLE = new URL('../../apps/customer/src/next/base/tradingview-markets.ts', import.meta.url);
const EVERY_MS = 5_000;
const DAY_MS = 86_400_000;

const same = (a, b) => a !== undefined && b !== undefined && a.replace(/\.?0+$/, '') === b.replace(/\.?0+$/, '');
/** A whole number keeps its zeros: "3580" isn't "358". */
const digits = (x) => (x === undefined ? undefined : x.includes('.') ? x : `${x}.0`);

/** `coin`: the future whose price has to agree. None for a coin to own. */
async function ask(exchange, name, coin) {
  const r = await fetch(`https://www.tradingview.com/symbols/${name}/?exchange=${exchange}`, {
    redirect: 'manual',
    headers: { 'user-agent': 'symbol-table-check/1.0' },
  });
  if (r.status === 403 || r.status === 429) throw new Error(`TradingView refuses this (${r.status}). Nothing was written.`);
  if (r.status !== 200) return { no: `no page (${r.status})` };
  const page = await r.text();
  const symbol = /"resolved_symbol":"([^"]+)"/.exec(page)?.[1];
  if (symbol !== `${exchange}:${name}`) return { no: `the page is of ${symbol ?? 'nothing'}` };
  if (!coin) return { yes: 'its page is there' };
  const bar = /"daily_bar":(\{[^}]*\})/.exec(page);
  if (!bar) return { no: 'the page has no price' };
  const { open, time } = JSON.parse(bar[1]);
  const at = Number(time) * 1000;
  const days = await reader.candles({ coin, interval: '1d', startMs: at, endMs: at + DAY_MS - 1 });
  const ours = days.find((day) => day.openMs === at)?.open;
  return same(digits(open), digits(ours))
    ? { yes: `opened at ${open} on both` }
    : { no: `opened at ${open} there, ${ours ?? 'unknown'} here` };
}

/** The table as it stands in the app. */
function written(futures, spot) {
  const lists = Object.entries(EXCHANGES).map(([list, name]) => `${/^\w+$/.test(list) ? list : `'${list}'`}: '${name}'`);
  return `/**
 * Made by \`node tooling/charts/tradingview.mjs\` on ${new Date().toISOString().slice(0, 10)}. Never by hand: run it again.
 * Each of these was found on TradingView's own public page under this very name, and opened that day at the same price as at Hyperliquid.
 */
/** Their name for each list of Hyperliquid's. */
export const EXCHANGES: Readonly<Record<string, string>> = { ${lists.join(', ')} };
/** Futures. There each is called by its coin in capitals and \`USDC.P\`: kPEPE is KPEPEUSDC.P. */
export const FUTURES =
  '${[...futures].sort().join(' ')}';
/** Coins to own: our market, then their name for it. */
export const SPOT =
  '${spot.join(' ')}';
`;
}

const listed = (flag) => {
  const at = process.argv.indexOf(flag);
  return at < 0 ? null : (process.argv[at + 1] ?? '').split(',');
};
const only = listed('--only'),
  before = FUTURES.split(' '),
  dexs = Object.keys(EXCHANGES).flatMap((list) => (list ? [list.slice(0, -1)] : [])),
  reader = new MarketReader({ events: {}, dexs });
try {
  const open = (await reader.markets()).map((m) => m.coin),
    wanted = new Set(process.argv.includes('--all') ? open : (only ?? [...before, ...(listed('--also') ?? [])])),
    futures = [],
    spot = [];
  const read = async (key, exchange, name, coin) => {
    const began = Date.now(),
      { yes, no } = await ask(exchange, name, coin);
    console.log(`${key}\t${yes ? `${exchange}:${name}` : '-'}\t${yes ?? no}`);
    await sleep(Math.max(0, EVERY_MS - (Date.now() - began)));
    return !!yes;
  };
  for (const coin of open.filter((one) => wanted.has(one))) {
    const at = coin.indexOf(':') + 1;
    if (await read(coin, EXCHANGES[coin.slice(0, at)], `${coin.slice(at).toUpperCase()}USDC.P`, coin)) futures.push(coin);
  }
  if (!only)
    for (const pair of SPOT.split(' ')) if (await read(...[pair.split('=')[0], EXCHANGES[''], pair.split('=')[1]])) spot.push(pair);
  console.log(`\n${futures.length + spot.length} have a sure counterpart.`);
  if (!only) {
    console.log(`new: ${futures.filter((one) => !before.includes(one)).join(' ') || 'none'}`);
    console.log(
      `gone: ${[...before, ...SPOT.split(' ')].filter((one) => !futures.includes(one) && !spot.includes(one)).join(' ') || 'none'}`,
    );
    writeFileSync(TABLE, written(futures, spot));
  }
} finally {
  reader.close();
}
