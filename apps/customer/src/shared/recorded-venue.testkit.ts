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

export type RecordedVenueRun = 'J-derivatives-01-hl-venue' | 'J-derivatives-03-hl-venue' | 'J-cex-spot-01-hl-venue';

const FROZEN: Record<RecordedVenueRun, string> = {
  'J-derivatives-01-hl-venue': 'frozen-2026-12-04-J-derivatives-01.json',
  'J-derivatives-03-hl-venue': 'frozen-2026-12-04-J-derivatives-03.json',
  'J-cex-spot-01-hl-venue': 'frozen-2026-12-04-J-cex-spot-01.json',
};

type RecordedVenueOrder = z.infer<typeof venueOrderSchema>;

export interface RecordedVenueAccount {
  readonly owner: string;
  readonly markets: VenueMarket[];
  readonly balances: VenueBalance[];
  readonly positions: VenuePosition[];
  readonly orders: RecordedVenueOrder[];
  readonly perpetualRates: VenueFeeRates;
}

export const RECORDED_OWNER = '0x1111111111111111111111111111111111111111';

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

function wire<T>(schema: ZodType<T>, value: unknown): T {
  return schema.parse(JSON.parse(JSON.stringify(encodeVenueWire(value))));
}

export function recordedVenueFetch(run: RecordedVenueRun, opts: { afterWrites?: number } = {}): ReplayFetch {
  const path = join(process.cwd(), '..', '..', 'packages', 'venue-hyperliquid', 'recordings', FROZEN[run]);
  const recording = parseRecording(JSON.parse(readFileSync(path, 'utf8')));
  return replayRecording(momentOf(recording, opts.afterWrites), { trader: RECORDED_OWNER });
}

function readsAt(run: RecordedVenueRun, afterWrites: number | undefined): HyperliquidWalletReads {
  return new HyperliquidWalletReads({ fetch: recordedVenueFetch(run, { afterWrites }), warn: () => undefined });
}

export async function recordedBestPrices(
  run: RecordedVenueRun,
  symbol: string,
  opts: { afterWrites?: number } = {},
): Promise<VenueBestPrices> {
  const best = await readsAt(run, opts.afterWrites).bestPrices(symbol);
  return wire(venueBestPricesSchema, best.value);
}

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
