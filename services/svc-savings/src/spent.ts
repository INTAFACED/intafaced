import type { Address } from 'viem';
import type { App } from './app.js';
import type { PersonRow } from './db.js';
import type { Head } from './network.js';

const TWO_WEEKS = 14n * 86_400n;
const PAGE = 50_000n;
const MOST_PAGES = 20n;
const FRESH_MS = 10 * 60_000;
/** Whole tens are easier to think with than what somebody happened to spend. */
const TEN = 10_000_000n;
const known = new WeakMap<App, Map<Address, { at: number; units: bigint }>>();

/** The first block that isn't older than this. */
async function since(app: App, head: Head, time: bigint): Promise<bigint> {
  let [low, high] = [BigInt(app.settings.env.SAVINGS_FROM_BLOCK), head.newest.number];
  while (low < high) {
    const middle = (low + high) / 2n;
    if ((await app.network.blockAt(middle)).time < time) low = middle + 1n;
    else high = middle;
  }
  return low;
}

/** What to offer as cash: what they paid out of their wallet in the last two weeks, in whole tens, and at least a floor of ours. The floor, when nobody can say. */
export async function keepFor(app: App, { wallet }: PersonRow, head: Head): Promise<bigint> {
  const { settings, log, network } = app;
  const all = known.get(app) ?? new Map<Address, { at: number; units: bigint }>();
  known.set(app, all);
  const before = all.get(wallet);
  if (before && Date.now() - before.at < FRESH_MS) return before.units;
  try {
    const from = await since(app, head, head.newest.time - TWO_WEEKS);
    let spent = 0n;
    if ((head.newest.number - from) / PAGE >= MOST_PAGES) return settings.keepFloor;
    for (let at = from; at <= head.newest.number; at += PAGE) {
      // A network may refuse to be asked about a block that isn't there yet.
      const last = at + PAGE - 1n;
      spent += await network.paid(wallet, { fromBlock: at, toBlock: last < head.newest.number ? last : head.newest.number });
    }
    const tens = ((spent + TEN - 1n) / TEN) * TEN;
    const units = tens > settings.keepFloor ? tens : settings.keepFloor;
    if (all.size > 10_000) all.clear();
    all.set(wallet, { at: Date.now(), units });
    return units;
  } catch (err) {
    log.warn({ err }, 'what somebody spent could not be read');
    return settings.keepFloor;
  }
}
