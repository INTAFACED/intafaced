#!/usr/bin/env node
/**
 * Before the daily run starts anything with a TEST wallet: does it hold enough to come through (.github/workflows/hl-venue-daily.yml, on main alone)?
 *   hl-daily-needs.mjs '<file> <file>'   the walks that this wallet does
 *   hl-daily-needs.mjs first-trade       the rehearsal of the first trade, and the look at a stop after it
 * It only reads. Short or unknown ends the job here, and nothing of a walk that pays money out has begun. Somebody fills the wallet up by hand
 * (hl-testnet-send.yml).
 */
import { pathToFileURL } from 'node:url';
import { createPublicClient, erc20Abi, formatUnits, http, parseUnits } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { HL_TESTNET_WALLET_NODE } from '../../../../tooling/scripts/local-test-venue.mjs';
import { hlLiveKey } from './hl-file-run.mjs';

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
/** TEST: what trading holds at the start of each walk, and what stays beside it with the coins. */
export const TRADING_NEEDS = '35';
export const COINS_KEEP = '20';

/** TEST: what a walk takes out of trading for good, measured on 1 and 2 January 2027 and rounded up: its trades, and what it pays out to a wallet. */
const COSTS = { 'next-hl-deposit-venue.pw.mjs': '0.5', 'next-hl-money-venue.pw.mjs': '3.5' };
const OTHER_COSTS = '0.3';
/** TEST: the rehearsal's order is for 30. It loses some cents and pays 5 out, and the look at a stop after it buys for 25. */
const FIRST_TRADE = [
  { what: 'the first trade', needs: '30', takes: '5.3' },
  { what: 'the look at a stop after half is closed', needs: '25', takes: '0' },
];

/**
 * The least a wallet may start with to do all of these, one after the other, and which of them asks the most. `onArbitrum`: what it holds there of the coin
 * the bridge takes. The deposit walk orders the next days' coins ahead, so a wallet that has none pays more.
 */
export function leastFor(files, onArbitrum) {
  const ahead = () => {
    const short = (wanted, has) => (wanted > has ? wanted - has + usd(BRIDGE_FEE) : 0n);
    const now = short(usd(BROUGHT), onArbitrum);
    const left = (now > 0n ? usd(BROUGHT) : onArbitrum) - usd(BROUGHT);
    return now + short(usd(BROUGHT) * BigInt(DAYS_AHEAD), left);
  };
  const steps = files.flatMap((file) => {
    if (file === 'first-trade') return FIRST_TRADE.map(({ what, needs, takes }) => ({ what, needs: usd(needs), takes: usd(takes) }));
    const takes = usd(COSTS[file] ?? OTHER_COSTS) + (file === 'next-hl-deposit-venue.pw.mjs' ? ahead() : 0n);
    return [{ what: file, needs: usd(TRADING_NEEDS), takes }];
  });
  let gone = 0n;
  let most = { what: 'nothing', least: 0n };
  for (const { what, needs, takes } of steps) {
    if (gone + needs > most.least) most = { what, least: gone + needs };
    gone += takes;
  }
  return most;
}

/** What it can trade with: an open trade's margin and result count, and so do dollars that lie idle with the coins, which each walk moves over first. */
export async function holds(owner) {
  const ask = async (type) => {
    const reply = await fetch(INFO, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type, user: owner }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!reply.ok) throw new Error(`${type}: HTTP ${reply.status}`);
    return await reply.json();
  };
  const [{ marginSummary }, { balances }] = await Promise.all([ask('clearinghouseState'), ask('spotClearinghouseState')]);
  const idle = usd(Number(balances.find((one) => one.coin === 'USDC')?.total ?? '0').toFixed(6)) - usd(COINS_KEEP);
  return usd(marginSummary.accountValue) + (idle > 0n ? idle : 0n);
}

/** Every question is asked up to four times: one without an answer says nothing about the money. */
async function asked(what, read) {
  for (let tries = 1; ; tries += 1) {
    try {
      return await read();
    } catch (error) {
      if (tries === 4) throw new Error(`${what} isn't known: ${error instanceof Error ? error.message.split('\n')[0] : String(error)}`);
      // oxlint-disable-next-line garden/no-real-clock-wait-in-tests -- an outside network that gave no answer is asked again a moment later
      await new Promise((done) => setTimeout(done, 5_000));
    }
  }
}

export async function enoughFor(files, { trading, onArbitrum, say = console.log }) {
  const [has, there] = await Promise.all([
    asked('what it holds for trading', trading),
    files.includes('next-hl-deposit-venue.pw.mjs') ? asked('what it holds on Arbitrum Sepolia', onArbitrum) : 0n,
  ]);
  const { what, least } = leastFor(files, there);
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
    onArbitrum: () => chain.readContract({ address: TAKES, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }),
  }).catch((error) => {
    console.log(`::error::the TEST wallet ${owner}: ${error.message}`);
    process.exitCode = 1;
  });
}
