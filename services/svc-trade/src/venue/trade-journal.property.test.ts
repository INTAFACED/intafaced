import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { Amount } from '@intafaced/ledger-client/money';
import type { UserVenueFill } from '@intafaced/venue-contracts';
import { roundTrips, type RoundTrip, type TripPart } from './trade-journal.js';

/*
 * The journal's closed trades, as a property (the defect class journal-history-projection): from a venue's fills on
 * several markets, roundTrips pairs every round trip the fills open and close, flat to flat or through a flip, with
 * each of its fills once, in the order the venue executed them, and nothing else. The rules it holds:
 *   - one order's pieces filled in one millisecond may reach the journal in any order (the venue's trade ids are not in
 *     execution order): each names the position before it, and every trade they fall in is still a row;
 *   - a position read taken at another moment than the fills (startPosition) shifts nothing: the position the venue
 *     names on each fill wins, and a fill the read left out drops only the trade it falls in;
 *   - fills that name no position pair from the read's start, in the order they filled.
 */

const UNIT = 10n ** 15n; // 0.001 of a contract
const FEE_UNIT = 10n ** 14n; // fee per 0.001 contract, in steps of 0.0001
const units = (n: number): Amount => BigInt(n) * UNIT;
const T0 = Date.parse('2026-12-05T19:00:00.000Z');

/** One market's run: its position before the first fill, then its position after each fill (each a move). */
interface MarketRun {
  readonly start: number;
  readonly path: readonly number[];
  /** Per fill: filled in the same millisecond as the fill before it on this market (honoured only on the same side). */
  readonly tied: readonly boolean[];
  readonly gaps: readonly number[];
  readonly venueFee: readonly number[];
  readonly builderFee: readonly number[];
  readonly offset: number;
}

const position = fc.integer({ min: -4, max: 4 });
const market: fc.Arbitrary<MarketRun> = fc
  .record({
    start: fc.oneof({ weight: 3, arbitrary: fc.constant(0) }, { weight: 1, arbitrary: position }),
    raw: fc.array(position, { minLength: 1, maxLength: 14 }),
    offset: fc.integer({ min: 0, max: 5_000 }),
  })
  .map(({ start, raw, offset }) => ({ start, path: raw.filter((p, i) => p !== (i === 0 ? start : raw[i - 1])), offset }))
  .filter((m) => m.path.length > 0)
  .chain(({ start, path, offset }) =>
    fc.record({
      start: fc.constant(start),
      path: fc.constant(path),
      offset: fc.constant(offset),
      tied: fc.array(fc.boolean(), { minLength: path.length, maxLength: path.length }),
      gaps: fc.array(fc.integer({ min: 1, max: 90_000 }), { minLength: path.length, maxLength: path.length }),
      venueFee: fc.array(fc.integer({ min: 0, max: 9 }), { minLength: path.length, maxLength: path.length }),
      builderFee: fc.array(fc.integer({ min: 0, max: 3 }), { minLength: path.length, maxLength: path.length }),
    }),
  );

const SYMBOLS = ['ETH-PERP', 'BTC-PERP', 'SOL-PERP'] as const;

/** Every fill as the venue executed it (with the position before it), and the round trips it closed, worked by hand. */
function executed(runs: readonly MarketRun[]): { fills: UserVenueFill[]; trips: { trip: RoundTrip; fillIds: Set<string> }[] } {
  const fills: UserVenueFill[] = [];
  const trips: { trip: RoundTrip; fillIds: Set<string> }[] = [];
  runs.forEach((run, m) => {
    const symbol = SYMBOLS[m]!;
    let before = run.start;
    let at = T0 + run.offset;
    let prevSide: 'buy' | 'sell' | null = null;
    // The trip in progress: null while one opened before the first fill is still open.
    let open: { side: 'long' | 'short'; parts: TripPart[]; largest: number; fillIds: Set<string> } | null = null;
    run.path.forEach((after, i) => {
      const side = after > before ? 'buy' : 'sell';
      if (!(run.tied[i] && side === prevSide)) at += run.gaps[i]!;
      prevSide = side;
      const size = Math.abs(after - before);
      const fill: UserVenueFill = {
        fillId: `${symbol}-${i}`,
        venueClientOrderId: i % 3 === 0 ? null : `o-${symbol}-${i}`,
        symbol,
        side,
        price: units(2_000_000 + 37 * i),
        amount: units(size),
        role: 'taker',
        venueFee: BigInt(run.venueFee[i]! * size) * FEE_UNIT,
        builderFee: BigInt(run.builderFee[i]! * size) * FEE_UNIT,
        feeAsset: 'USDC',
        realisedPnl:
          before !== 0 && Math.sign(after) !== Math.sign(before)
            ? units(i + 1)
            : before !== 0 && Math.abs(after) < Math.abs(before)
              ? units(-i - 1)
              : null,
        filledAt: new Date(at),
        positionBefore: units(before),
      };
      fills.push(fill);
      const part = (amount: number, opening: boolean, split: boolean): TripPart => ({
        fillId: fill.fillId,
        venueClientOrderId: fill.venueClientOrderId,
        side,
        price: fill.price,
        amount: units(amount),
        venueFee: BigInt(run.venueFee[i]! * amount) * FEE_UNIT,
        builderFee: BigInt(run.builderFee[i]! * amount) * FEE_UNIT,
        realisedPnl: opening ? null : fill.realisedPnl,
        feeAsset: 'USDC',
        filledAt: fill.filledAt,
        opening,
        split,
      });
      const close = (closing: TripPart) => {
        if (open) {
          open.parts.push(closing);
          open.fillIds.add(fill.fillId);
          const first = open.parts[0]!;
          trips.push({
            trip: {
              symbol,
              side: open.side,
              parts: open.parts,
              tradeId: first.fillId,
              openedAt: first.filledAt,
              closedAt: fill.filledAt,
              feeAsset: 'USDC',
              largest: units(open.largest),
            },
            fillIds: open.fillIds,
          });
        }
        open = null;
      };
      const start = (amount: number, split: boolean) => {
        open = { side: after > 0 ? 'long' : 'short', parts: [part(amount, true, split)], largest: amount, fillIds: new Set([fill.fillId]) };
      };
      if (before === 0) start(size, false);
      else if (after === 0) close(part(size, false, false));
      else if (Math.sign(after) !== Math.sign(before)) {
        close(part(Math.abs(before), false, true));
        start(Math.abs(after), true);
      } else if (open) {
        const o: { parts: TripPart[]; largest: number; fillIds: Set<string> } = open;
        o.parts.push(part(size, Math.abs(after) > Math.abs(before), false));
        o.largest = Math.max(o.largest, Math.abs(after));
        o.fillIds.add(fill.fillId);
      }
      before = after;
    });
  });
  return { fills, trips };
}

const byClose = (a: RoundTrip, b: RoundTrip) => a.closedAt.getTime() - b.closedAt.getTime() || a.symbol.localeCompare(b.symbol);

const scenario = fc
  .record({
    runs: fc.array(market, { minLength: 1, maxLength: SYMBOLS.length }),
    // false: the venue names no position on its fills, so the read's own start and the fills' order are all there is.
    named: fc.boolean(),
    stale: fc.array(fc.option(position, { nil: undefined }), { minLength: SYMBOLS.length, maxLength: SYMBOLS.length }),
    gap: fc.option(fc.nat(), { nil: undefined }),
  })
  .chain((s) => {
    const n = s.runs.reduce((k, r) => k + r.path.length, 0);
    return fc.record({ s: fc.constant(s), order: fc.array(fc.nat(), { minLength: n, maxLength: n }) });
  });

describe('trade journal: round trips from the venue fills, as a property (journal-history-projection)', () => {
  // Catches: a journal that loses, merges, splits wrongly or shifts closed trades: pieces of one millisecond paired in the order they arrived rather than the order they filled, a position read taken at another moment than the fills believed over the position each fill names, a fill missing from the read pairing two trades across the gap, a flip's size and fees split wrongly, or a trade still open at either end counted. Types and the hand-worked examples miss it: each example fixes one arrival order, one read and one market, while the property draws every order, read and mix of markets against a hand-worked oracle.
  it('pairs every round trip the fills open and close, each fill once in execution order, whatever order the pieces of one millisecond arrive in, whatever the position read says, and drops only the trade a missing fill falls in', () => {
    fc.assert(
      fc.property(scenario, ({ s, order }) => {
        const { fills, trips } = executed(s.runs);
        let given: UserVenueFill[];
        let startPosition: Map<string, Amount>;
        let wanted = trips;
        if (s.named) {
          // The venue hands the fills over in any order; the position read may be taken at another moment than the fills.
          given = fills
            .map((f, i) => ({ f, k: order[i]! }))
            .sort((x, y) => x.k - y.k)
            .map(({ f }) => f);
          startPosition = new Map(s.runs.flatMap((_, m) => (s.stale[m] === undefined ? [] : [[SYMBOLS[m]!, units(s.stale[m]!)] as const])));
          // A fill the read left out, of those filled alone in their millisecond on their market. (One missing from a
          // millisecond's pieces leaves the rest unchainable, and main then keeps them in the order given: the trade
          // after it can drop too. Not claimed here.)
          const alone = fills.filter(
            (f) => fills.filter((o) => o.symbol === f.symbol && o.filledAt.getTime() === f.filledAt.getTime()).length === 1,
          );
          const missing = s.gap === undefined || alone.length === 0 ? undefined : alone[s.gap % alone.length]!.fillId;
          if (missing !== undefined) {
            given = given.filter((f) => f.fillId !== missing);
            wanted = trips.filter((t) => !t.fillIds.has(missing));
          }
        } else {
          given = fills.map(({ positionBefore: _p, ...f }) => f);
          startPosition = new Map(s.runs.map((r, m) => [SYMBOLS[m]!, units(r.start)]));
        }
        const got = roundTrips(given, startPosition);
        const closes = got.map((t) => t.closedAt.getTime());
        expect(closes).toEqual([...closes].sort((x, y) => x - y));
        expect([...got].sort(byClose)).toEqual(wanted.map((t) => t.trip).sort(byClose));
      }),
      { includeErrorInReport: true },
    );
  });
});
