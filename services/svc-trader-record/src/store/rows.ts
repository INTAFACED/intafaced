import { parseAmount } from '@intafaced/money-math';
import { createHash } from 'node:crypto';
import { canonical, transferOf, type Event, type Fill, type Funding } from '../domain/events.js';
import type { Markets } from '../venue/markets.js';
import { objectOf } from './db.js';
import type { VenueFill, VenueFunding, VenueLedgerUpdate } from '../venue/rows.js';

const DAY = 86_400_000;

/** What an answer has is listed, whatever an earlier one said. */
const LISTED = { unlisted_since: null, set_aside: false } as const;

/** How each thing the venue lists is kept. The keys that keep doubles out are in the migration. */
export const fillRow = (address: string, f: VenueFill, ord: number) => ({
  address,
  tid: f.tid,
  oid: f.oid,
  side: f.side,
  ord,
  time_ms: f.time,
  coin: f.coin,
  px: f.px,
  sz: f.sz,
  start_position: f.startPosition,
  dir: f.dir,
  closed_pnl: f.closedPnl,
  fee: f.fee,
  app_fee: f.builderFee ?? '0',
  fee_token: f.feeToken,
  crossed: f.crossed,
  liquidated: f.liquidation?.liquidatedUser?.toLowerCase() === address,
  hash: f.hash,
  twap_id: f.twapId ?? null,
  ...LISTED,
});
export const fundingRow = (address: string, f: VenueFunding) => ({
  address,
  coin: f.delta.coin,
  time_ms: f.time,
  amount: f.delta.usdc,
  position: f.delta.szi,
  rate: f.delta.fundingRate,
  samples: f.delta.nSamples ?? null,
  ...LISTED,
});
/** What tells one row from another. */
export const fillKey = (f: VenueFill): string => `${f.tid} ${f.side} ${f.time} ${f.coin}`;
export const fundingKey = (f: VenueFunding): string => `${f.delta.coin} ${f.time}`;
/**
 * An entry has no number of its own, and what the venue does by itself has no hash either. So it is told from others of its moment by all
 * that is in it, and only entries that are alike to the last letter are counted: first, second, third. A page always starts with a whole
 * millisecond, so counting works.
 */
export function ledgerRows(address: string, updates: readonly VenueLedgerUpdate[]) {
  const count = new Map<string, number>();
  return updates.map((l) => {
    const content = createHash('sha256').update(canonical(l.delta)).digest('hex');
    const key = `${l.time} ${l.hash} ${content}`;
    const nth = (count.get(key) ?? 0) + 1;
    count.set(key, nth);
    return { address, time_ms: l.time, entry: `${l.hash} ${content} ${nth}`, hash: l.hash, type: l.delta.type, delta: l.delta, ...LISTED };
  });
}

type Stored = Readonly<Record<string, unknown>>;
const amount = (value: unknown) => parseAmount(String(value));
const isOpen = (row: Stored): boolean => row.unlisted_since !== null && row.unlisted_since !== undefined;

/** Rows as they are stored, in the order they are stored in, made into events in the order of their time. */
export function toEvents(
  address: string,
  markets: Pick<Markets, 'of'>,
  rows: { readonly fills: readonly Stored[]; readonly funding: readonly Stored[]; readonly ledger: readonly Stored[] },
): Event[] {
  const events: Event[] = [
    ...rows.ledger.map((l) => ({
      ...transferOf(address, {
        t: Number(l.time_ms),
        hash: String(l.hash),
        venueType: String(l.type),
        delta: objectOf(l.delta),
      }),
      isOpen: isOpen(l),
    })),
    ...rows.funding.map((f): Funding => {
      const coin = String(f.coin);
      const samples = f.samples === null ? null : Number(f.samples);
      return {
        kind: 'funding',
        // The venue stamps a day's sum with the midnight before it. It belongs at the end: the money may have come in during the day.
        t: Number(f.time_ms) + (samples === null ? 0 : DAY - 1),
        coin,
        token: markets.of(coin).token,
        amount: amount(f.amount),
        position: amount(f.position),
        rate: amount(f.rate),
        samples,
        isOpen: isOpen(f),
      };
    }),
    ...rows.fills.map((f): Fill => {
      const coin = String(f.coin);
      const appFee = amount(f.app_fee);
      return {
        kind: 'fill',
        t: Number(f.time_ms),
        coin,
        market: markets.of(coin, String(f.fee_token)),
        buy: f.side === 'B',
        px: amount(f.px),
        sz: amount(f.sz),
        start: amount(f.start_position),
        dir: String(f.dir),
        closed: amount(f.closed_pnl),
        venueFee: amount(f.fee) - appFee,
        appFee,
        feeToken: String(f.fee_token),
        crossed: Boolean(f.crossed),
        liquidated: Boolean(f.liquidated),
        hash: String(f.hash),
        tid: String(f.tid),
        oid: String(f.oid),
        twapId: f.twap_id === null || f.twap_id === undefined ? null : String(f.twap_id),
        app: f.app === null || f.app === undefined ? null : String(f.app),
        isOpen: isOpen(f),
      };
    }),
  ];
  return events.sort((a, b) => a.t - b.t);
}
