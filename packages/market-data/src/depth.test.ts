import { describe, expect, it } from 'vitest';
import { formatAmount } from '@intafaced/ledger-client/money';
import { CaptureLog } from '@intafaced/connect-data-lake';
import { applyDelta, bookFromSnapshot, ingestVenueDepthSnapshot, type DepthBook, type DepthSnapshot, type WireLevel } from './depth.js';

const MARKET = 'BTC-USDT';

function snapshot(sequence: number, bids: WireLevel[], asks: WireLevel[]): DepthSnapshot {
  return { type: 'snapshot', marketId: MARKET, sequence, bids, asks };
}

function book(sequence: number, bids: WireLevel[], asks: WireLevel[]): DepthBook {
  return bookFromSnapshot(snapshot(sequence, bids, asks));
}

/** Hub reads `.bids` / `.asks` on the result with no refusal check. */
function callerResting(s: DepthSnapshot): boolean {
  const book = bookFromSnapshot(s);
  return book.bids.size > 0 || book.asks.size > 0;
}

/** Sequenced-book `#bookFrom` returns the snapshot straight into a `DepthBook`. */
function callerBookFrom(sequence: number, bids: readonly WireLevel[], asks: readonly WireLevel[]): DepthBook {
  return bookFromSnapshot({
    type: 'snapshot',
    marketId: MARKET,
    sequence,
    bids: bids.map(([price, qty]) => [price, qty] as WireLevel),
    asks: asks.map(([price, qty]) => [price, qty] as WireLevel),
  });
}

function caught(s: DepthSnapshot): unknown {
  try {
    return bookFromSnapshot(s);
  } catch (err) {
    return err;
  }
}

describe('snapshot is a full replace — prior book is discarded', () => {
  it('a later snapshot that omits a prior price does not keep that rest', () => {
    const prior = book(
      1,
      [
        ['100', '1'],
        ['99', '2'],
      ],
      [],
    );
    expect(prior.bids.has('100')).toBe(true);

    const next = book(2, [['99', '2']], []);
    expect(next.bids.has('100')).toBe(false);
    expect(formatAmount(next.bids.get('99')!)).toBe('2');
  });

  it('a later snapshot that lists a prior price at qty 0 does not keep that rest', () => {
    const prior = book(1, [['100', '1']], []);
    expect(prior.bids.has('100')).toBe(true);

    const next = book(2, [['100', '0']], []);
    expect(next.bids.has('100')).toBe(false);
    expect(next.bids.size).toBe(0);
  });
});

describe('negative quantity must not rest', () => {
  it.each(['-0', '-0.000', '-0.000000000000000000'] as const)('treats qty "%s" as a valid zero delete', (qty) => {
    const result = bookFromSnapshot(snapshot(1, [['100', qty]], []));
    expect(result).toMatchObject({ marketId: MARKET, sequence: 1 });
    expect(result.bids.size).toBe(0);
  });

  it('callers that take a DepthBook do not receive one for qty "-1"', () => {
    expect(callerResting(snapshot(1, [['100', '1']], [['101', '2']]))).toBe(true);
    const good = callerBookFrom(1, [['100', '1']], [['101', '2']]);
    expect(good.sequence).toBe(1);
    expect(good.bids.size).toBe(1);
    expect(good.asks.size).toBe(1);

    let thrown: unknown;
    try {
      callerBookFrom(1, [['100', '-1']], []);
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toEqual({ ok: false, reason: 'invalid-qty', expected: 1, got: 1 });
    expect(thrown).not.toHaveProperty('bids');
    expect(thrown).not.toHaveProperty('asks');
    expect(thrown).not.toHaveProperty('book');

    expect(() => callerResting(snapshot(1, [['100', '-1']], []))).toThrow();
  });

  it('refuses a snapshot qty "-1" with invalid-qty instead of a quiet book', () => {
    const refused = caught(snapshot(1, [['100', '-1']], []));
    expect(refused).toEqual({ ok: false, reason: 'invalid-qty', expected: 1, got: 1 });
    expect(refused).not.toHaveProperty('bids');
    expect(refused).not.toHaveProperty('asks');
    expect(refused).not.toHaveProperty('book');

    const partial = caught(
      snapshot(
        1,
        [
          ['100', '5'],
          ['99', '-1'],
        ],
        [],
      ),
    );
    expect(partial).toEqual({ ok: false, reason: 'invalid-qty', expected: 1, got: 1 });
    expect(partial).not.toHaveProperty('bids');

    const ask = caught(snapshot(1, [], [['100', '-1']]));
    expect(ask).toEqual({ ok: false, reason: 'invalid-qty', expected: 1, got: 1 });
  });
});

describe('the sequence check — what stops a book drifting', () => {
  it('accepts the first delta after a snapshot', () => {
    const fresh = book(42, [['100', '1']], []);
    const result = applyDelta(fresh, { type: 'delta', marketId: MARKET, fromSequence: 42, sequence: 43, bids: [['100', '2']], asks: [] });

    expect(result.ok).toBe(true);
  });
});

describe('ingestVenueDepthSnapshot — absent vs measured', () => {
  it('does not publish a book when a connected snapshot qty is negative', () => {
    const lake = new CaptureLog({ now: () => new Date('2026-08-16T13:00:04.000Z') });
    const result = ingestVenueDepthSnapshot(lake, {
      venueId: 'binance-spot',
      marketId: MARKET,
      connection: 'connected',
      snapshot: snapshot(4, [['100', '-1']], [['101', '2']]),
    });
    expect(result.book).toBeNull();
  });
});
