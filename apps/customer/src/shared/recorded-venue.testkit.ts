// The venue's own answers for the desk's render tests: recorded answers of the Hyperliquid TEST network
// (packages/venue-hyperliquid/recordings) played back through the real adapter's reads, encoded as the
// door sends them and checked by the door's own reply schemas. A desk test takes the account's markets, balances,
// positions and open orders from here instead of writing the venue's answers by hand, so a name or shape the venue
// really uses (the perp account's `USDC-PERP` row) reaches the screen as the venue gives it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z, type ZodType } from 'zod';
import { HyperliquidWalletReads } from '@intafaced/venue-hyperliquid/wallet-reads';
import { parseRecording, replayRecording, type HlRecording, type ReplayFetch } from '@intafaced/venue-hyperliquid';
import { encodeVenueWire, type UserVenueAccount } from '@intafaced/venue-contracts';
import {
  feeRatesSchema,
  venueBalanceSchema,
  venueBestPricesSchema,
  venueMarketSchema,
  venueOrderSchema,
  venuePositionSchema,
  type VenueBalance,
  type VenueBestPrices,
  type VenueFeeRates,
  type VenueMarket,
  type VenuePosition,
} from '@intafaced/contracts/trade-venue-door';

/** The recorded runs a desk test may play, as their files are named in packages/venue-hyperliquid/recordings. */
export type RecordedVenueRun = 'J-derivatives-01-hl-venue' | 'J-derivatives-03-hl-venue' | 'J-cex-spot-01-hl-venue';

/**
 * Each run as main held it on 4 Dec: the daily live run rewrites `<run>.json`, so a desk test plays this frozen copy and
 * keeps its figures (packages/venue-hyperliquid/src/daily-recordings-unread.test.ts).
 */
const FROZEN: Record<RecordedVenueRun, string> = {
  'J-derivatives-01-hl-venue': 'frozen-2026-12-04-J-derivatives-01.json',
  'J-derivatives-03-hl-venue': 'frozen-2026-12-04-J-derivatives-03.json',
  'J-cex-spot-01-hl-venue': 'frozen-2026-12-04-J-cex-spot-01.json',
};

export type RecordedVenueOrder = z.infer<typeof venueOrderSchema>;

/** One account as the venue answered it, in the door's wire form. */
export interface RecordedVenueAccount {
  readonly owner: string;
  readonly markets: VenueMarket[];
  readonly balances: VenueBalance[];
  readonly positions: VenuePosition[];
  readonly orders: RecordedVenueOrder[];
  /** The account's own perpetual rates, as the venue's `userFees` answered for its address (the door's `/fee-tier`). */
  readonly perpetualRates: VenueFeeRates;
}

/** The address the recordings' `<trader>` is played back as. */
export const RECORDED_OWNER = '0x1111111111111111111111111111111111111111';

/**
 * The recording's calls up to its `afterWrites`-th signed action (all of them when omitted), with the actions left out:
 * every read then answers the last state the venue reported before the next action, as one moment of the account.
 */
function momentOf(recording: HlRecording, afterWrites: number | undefined): HlRecording {
  const calls: HlRecording['calls'][number][] = [];
  let writes = 0;
  for (const call of recording.calls) {
    if (call.path === '/exchange') {
      writes += 1;
      if (afterWrites !== undefined && writes > afterWrites) break;
      continue;
    }
    calls.push(call);
  }
  if (afterWrites !== undefined && writes < afterWrites) throw new Error(`the recording holds ${writes} actions, not ${afterWrites}`);
  return { ...recording, calls };
}

/** A read's answer as the door sends it: every amount a decimal string, checked by the door's own schema. */
function wire<T>(schema: ZodType<T>, value: unknown): T {
  return schema.parse(JSON.parse(JSON.stringify(encodeVenueWire(value))));
}

/**
 * The venue's read endpoint answering as a recording did after its `afterWrites`-th action (its last state when omitted),
 * for the recorded owner (`RECORDED_OWNER`): the fetch a test hands the desk's own reader, so a read the desk makes many
 * times reads the venue's own answer each time.
 */
export function recordedVenueFetch(run: RecordedVenueRun, opts: { afterWrites?: number } = {}): ReplayFetch {
  // From the customer app's folder, where its tests run (a DOM test's module URL is not a file).
  const path = join(process.cwd(), '..', '..', 'packages', 'venue-hyperliquid', 'recordings', FROZEN[run]);
  const recording = parseRecording(JSON.parse(readFileSync(path, 'utf8')));
  return replayRecording(momentOf(recording, opts.afterWrites), { trader: RECORDED_OWNER });
}

/** The real adapter's reads over a recording, as it stood after its `afterWrites`-th action (its last state when omitted). */
function readsAt(run: RecordedVenueRun, afterWrites: number | undefined): HyperliquidWalletReads {
  return new HyperliquidWalletReads({ fetch: recordedVenueFetch(run, { afterWrites }), warn: () => undefined });
}

/**
 * A market's best bid and ask as the venue's public book (`l2Book`) answered at that moment, read by the real adapter
 * (the door's `/best`). It throws where the recording holds no book for the market.
 */
export async function recordedBestPrices(
  run: RecordedVenueRun,
  symbol: string,
  opts: { afterWrites?: number } = {},
): Promise<VenueBestPrices> {
  const best = await readsAt(run, opts.afterWrites).bestPrices(symbol);
  return wire(venueBestPricesSchema, best.value);
}

/** The account a recording holds after its `afterWrites`-th action (its last state when omitted), read by the real adapter. */
export async function recordedVenueAccount(run: RecordedVenueRun, opts: { afterWrites?: number } = {}): Promise<RecordedVenueAccount> {
  const reads = readsAt(run, opts.afterWrites);
  const account: UserVenueAccount = { venueId: 'hyperliquid-testnet', owner: RECORDED_OWNER, subAccount: null };
  const [markets, balances, positions, orders, fees] = await Promise.all([
    reads.markets(null),
    reads.balances(account),
    reads.positions(account),
    reads.openOrders(account),
    reads.feeStatus(account),
  ]);
  const own = fees.value.account;
  if (!own) throw new Error('the venue answered no rates for the recorded account');
  return {
    owner: RECORDED_OWNER,
    markets: wire(z.array(venueMarketSchema), markets.value),
    balances: wire(z.array(venueBalanceSchema), balances.value),
    positions: wire(z.array(venuePositionSchema), positions.value),
    orders: wire(z.array(venueOrderSchema), orders.value),
    perpetualRates: wire(feeRatesSchema, own.perpetual),
  };
}
