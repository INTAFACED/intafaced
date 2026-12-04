// The venue's own answers for the desk's render tests: recorded answers of the Hyperliquid TEST network
// (packages/venue-hyperliquid/recordings) played back through the real adapter's reads, encoded as the
// door sends them and checked by the door's own reply schemas. A desk test takes the account's markets, balances,
// positions and open orders from here instead of writing the venue's answers by hand, so a name or shape the venue
// really uses (the perp account's `USDC-PERP` row) reaches the screen as the venue gives it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z, type ZodType } from 'zod';
import { HyperliquidWalletReads } from '@intafaced/venue-hyperliquid/wallet-reads';
import { HyperliquidTestnetUserVenue, parseRecording, replayRecording, type HlRecording } from '@intafaced/venue-hyperliquid';
import { encodeVenueWire, type UserVenueAccount } from '@intafaced/venue-contracts';
import {
  venueBalanceSchema,
  venueMarketSchema,
  venueOrderSchema,
  venuePositionSchema,
  venuePrintSchema,
  type VenueBalance,
  type VenueMarket,
  type VenuePosition,
  type VenuePrint,
} from '@intafaced/contracts/trade-venue-door';

/** The recorded runs a desk test may play, as their files are named in packages/venue-hyperliquid/recordings. */
export type RecordedVenueRun = 'J-derivatives-01-hl-venue' | 'J-derivatives-03-hl-venue' | 'J-cex-spot-01-hl-venue';

export type RecordedVenueOrder = z.infer<typeof venueOrderSchema>;

/** One account as the venue answered it, in the door's wire form. */
export interface RecordedVenueAccount {
  readonly owner: string;
  readonly markets: VenueMarket[];
  readonly balances: VenueBalance[];
  readonly positions: VenuePosition[];
  readonly orders: RecordedVenueOrder[];
}

/** The address the recordings' `<trader>` is played back as. */
const RECORDED_OWNER = '0x1111111111111111111111111111111111111111';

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

function loadRecording(run: RecordedVenueRun): HlRecording {
  // From the customer app's folder, where its tests run (a DOM test's module URL is not a file).
  const path = join(process.cwd(), '..', '..', 'packages', 'venue-hyperliquid', 'recordings', `${run}.json`);
  return parseRecording(JSON.parse(readFileSync(path, 'utf8')));
}

/**
 * The venue's public prints on `symbol` as a recording last answered them (`recentTrades`), read by the venue server's
 * own adapter and sent as the door sends them: the tape the perp desk's volume studies read.
 */
export async function recordedVenueTrades(run: RecordedVenueRun, symbol: string, limit = 30): Promise<VenuePrint[]> {
  const venue = new HyperliquidTestnetUserVenue({
    appEnv: 'test',
    fetch: replayRecording(momentOf(loadRecording(run), undefined), { trader: RECORDED_OWNER }),
  });
  return wire(z.array(venuePrintSchema), (await venue.trades(symbol, limit)).value);
}

/** The account a recording holds after its `afterWrites`-th action (its last state when omitted), read by the real adapter. */
export async function recordedVenueAccount(run: RecordedVenueRun, opts: { afterWrites?: number } = {}): Promise<RecordedVenueAccount> {
  const recording = loadRecording(run);
  const replay = replayRecording(momentOf(recording, opts.afterWrites), { trader: RECORDED_OWNER });
  const reads = new HyperliquidWalletReads({ fetch: replay, warn: () => undefined });
  const account: UserVenueAccount = { venueId: 'hyperliquid-testnet', owner: RECORDED_OWNER, subAccount: null };
  const [markets, balances, positions, orders] = await Promise.all([
    reads.markets(null),
    reads.balances(account),
    reads.positions(account),
    reads.openOrders(account),
  ]);
  return {
    owner: RECORDED_OWNER,
    markets: wire(z.array(venueMarketSchema), markets.value),
    balances: wire(z.array(venueBalanceSchema), balances.value),
    positions: wire(z.array(venuePositionSchema), positions.value),
    orders: wire(z.array(venueOrderSchema), orders.value),
  };
}
