#!/usr/bin/env node
/**
 * Before the daily run starts anything with a TEST wallet: does it hold enough to come through (.github/workflows/hl-venue-daily.yml, on main alone)?
 *   hl-daily-needs.mjs '<file> <file>'   the walks that this wallet does
 *   hl-daily-needs.mjs first-trade       the rehearsal of the first trade, and the look at a stop after it
 * It only reads. Short or unknown ends the job here, and nothing of a walk that pays money out has begun. Somebody fills the wallet up by hand
 * (hl-testnet-send.yml).
 */
import { pathToFileURL } from 'node:url';
import { createPublicClient, erc20Abi, formatUnits, http, parseUnits, withRetry } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { HL_TESTNET_WALLET_NODE } from '../../../../tooling/scripts/local-test-venue.mjs';
import { hlLiveKey } from './hl-file-run.mjs';
import { toUnits } from './stack.mjs';

const usd = (text) => parseUnits(text, 6);
const INFO = 'https://api.hyperliquid-testnet.xyz/info';
/** External: the test USDC that Hyperliquid's bridge on Arbitrum Sepolia takes in (Hyperliquid docs, for-developers/api/bridge2). */
export const TAKES = '0x1baabb04529d43a73232b713c0fe471f7c7334d5';
/** External: the bridge keeps this much of every withdrawal over it. */
export const BRIDGE_FEE = '1';
/** TEST: the least that the bridge takes, and what the deposit walk brings in. Less than that would be lost. */
export const BROUGHT = '5';
/** TEST: for how many days the wallet then holds what the bridge takes in. */
export const DAYS_AHEAD = 2;
/**
 * TEST: what trading holds at the start of each walk, and what stays beside it with the coins. By the exchange's fills of 2 January 2027 a walk ties up 26.3
 * at most at 1×, and the large order in pieces asks for 27 at 5×. A walk that buys more at 1× raises this first.
 */
export const TRADING_NEEDS = '34';
export const COINS_KEEP = '20';
/**
 * TEST: what the money walk pays for a coin. It buys whole PURR for 10 or more, so less won't do. Each run its dollars for coins lose about 0.17, and on
 * 2 January 2027 they stood at 15.96. Below `COINS_LOW` the walk brings them up to `COINS_FILL` out of trading.
 */
export const COIN_PAYS = '16';
const [COINS_LOW, COINS_FILL] = ['16.3', '18'].map(toUnits);
/** TEST: less than this isn't worth moving over from the coins. */
export const WORTH_A_MOVE = '1';

/** TEST: what a walk takes out of trading for good, measured on 1 and 2 January 2027 and rounded up: its trades, and what it pays out to a wallet. */
const COSTS = { 'next-hl-deposit-venue.pw.mjs': '0.5', 'next-hl-money-venue.pw.mjs': '3.5' };
const OTHER_COSTS = '0.3';
const BUYS_A_COIN = 'next-hl-money-venue.pw.mjs';
/** TEST: the rehearsal's order is for 30. It loses some cents and pays 5 out, and the look at a stop after it buys for 25. */
const FIRST_TRADE = [
  { what: 'the first trade', needs: '30', takes: '5.3' },
  { what: 'the look at a stop after half is closed', needs: '25', takes: '0' },
];

/**
 * The least a wallet may start with to do all of these, one after the other, and which of them asks the most. `onArbitrum`: what it holds there of the coin
 * the bridge takes. The deposit walk orders the next days' coins ahead, so a wallet that has none pays more. `toCoins`: what the money walk first moves
 * over to its dollars for coins (`missingForCoins`).
 */
export function leastFor(files, onArbitrum, toCoins = 0n) {
  const ahead = () => {
    const short = (wanted, has) => (wanted > has ? wanted - has + usd(BRIDGE_FEE) : 0n);
    const now = short(usd(BROUGHT), onArbitrum);
    const left = (now > 0n ? usd(BROUGHT) : onArbitrum) - usd(BROUGHT);
    return now + short(usd(BROUGHT) * BigInt(DAYS_AHEAD), left);
  };
  const steps = files.flatMap((file) => {
    if (file === 'first-trade') return FIRST_TRADE.map(({ what, needs, takes }) => ({ what, needs: usd(needs), takes: usd(takes) }));
    const takes = usd(COSTS[file] ?? OTHER_COSTS) + (file === 'next-hl-deposit-venue.pw.mjs' ? ahead() : 0n);
    return [{ what: file, needs: usd(TRADING_NEEDS) + (file === BUYS_A_COIN ? toCoins : 0n), takes }];
  });
  let gone = 0n;
  let most = { what: 'nothing', least: 0n };
  for (const { what, needs, takes } of steps) {
    if (gone + needs > most.least) most = { what, least: gone + needs };
    gone += takes;
  }
  return most;
}

/** Whole cents, like the walk moves them, and a wallet's millionths. */
const [CENT, MILLIONTH] = [toUnits('0.01'), toUnits('0.000001')];
const down = (units, step) => units - (((units % step) + step) % step);

/**
 * What it can trade with, in millionths and never rounded up. An open trade's margin and result count. Of the dollars that lie with the coins only what the
 * walk then really moves over does (next-hl.mjs, `purse`): nothing that an order there holds, and nothing of what stays. An answer that isn't an amount
 * throws: that is unknown, and never zero.
 */
export function tradable({ marginSummary }, { balances }) {
  const dollars = balances.find((one) => one.coin === 'USDC') ?? { total: '0', hold: '0' };
  const spare = toUnits(dollars.total) - toUnits(dollars.hold) - toUnits(COINS_KEEP);
  const idle = spare >= toUnits(WORTH_A_MOVE) ? down(spare, CENT) : 0n;
  return down(toUnits(marginSummary.accountValue) + idle, MILLIONTH) / MILLIONTH;
}

/** What the money walk moves from trading to its dollars for coins before it buys one, in whole cents and as units. An answer that isn't an amount throws. */
export function missingForCoins({ balances }) {
  const dollars = balances.find((one) => one.coin === 'USDC') ?? { total: '0', hold: '0' };
  const free = toUnits(dollars.total) - toUnits(dollars.hold);
  return free < COINS_LOW ? COINS_FILL - down(free, CENT) : 0n;
}

/** TEST: what the second and the third wallet keep for the next ten runs: what their walks ask for, and about 0.25 a run. */
const OTHERS_KEEP = usd('38');
/** What the second wallet can give, in whole cents: first what the third lacks, then the rest to the first. Nothing under 1. */
export function shares({ second, third }) {
  const least = (a, b) => (a < b ? a : b);
  const given = (amount) => (amount >= usd(WORTH_A_MOVE) ? amount - (amount % usd('0.01')) : 0n);
  const spare = second - OTHERS_KEEP;
  const toThird = given(least(spare, OTHERS_KEEP - third));
  return { toThird, toFirst: given(spare - toThird) };
}

async function ask(type, user) {
  const reply = await fetch(INFO, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type, user }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!reply.ok) throw new Error(`${type}: HTTP ${reply.status}`);
  return await reply.json();
}
export const holds = async (owner) =>
  tradable(...(await Promise.all([ask('clearinghouseState', owner), ask('spotClearinghouseState', owner)])));
/** In millionths, like everything that `leastFor` reckons with. */
export const coinsLack = async (owner) => missingForCoins(await ask('spotClearinghouseState', owner)) / MILLIONTH;

/** Every question is asked up to four times: one without an answer says nothing about the money. */
const asked = (what, read) =>
  withRetry(read, { retryCount: 3, delay: 5_000 }).catch((error) => {
    throw new Error(`${what} isn't known: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
  });

export async function enoughFor(files, { trading, onArbitrum, toCoins, say = console.log }) {
  const [has, there, over] = await Promise.all([
    asked('what it holds for trading', trading),
    files.includes('next-hl-deposit-venue.pw.mjs') ? asked('what it holds on Arbitrum Sepolia', onArbitrum) : 0n,
    files.includes(BUYS_A_COIN) ? asked('what it holds for coins', toCoins) : 0n,
  ]);
  const { what, least } = leastFor(files, there, over);
  const words = `${formatUnits(has, 6)} test USDC for trading, and this run needs ${formatUnits(least, 6)} for ${what}`;
  if (has < least)
    throw new Error(`${words}: ${formatUnits(least - has, 6)} is missing. Nothing was started. By hand: hl-testnet-send.yml`);
  say(`it holds ${words}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = (process.argv[2] ?? '').split(/\s+/).filter(Boolean);
  if (files.length === 0) throw new Error("usage: hl-daily-needs.mjs '<file> <file>' | first-trade");
  const owner = privateKeyToAccount(hlLiveKey()).address.toLowerCase();
  const chain = createPublicClient({ transport: http(HL_TESTNET_WALLET_NODE.url), cacheTime: 0 });
  await enoughFor(files, {
    trading: () => holds(owner),
    toCoins: () => coinsLack(owner),
    onArbitrum: () => chain.readContract({ address: TAKES, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }),
  }).catch((error) => {
    console.log(`::error::the TEST wallet ${owner}: ${error.message}`);
    process.exitCode = 1;
  });
}
