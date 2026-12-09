import { describe, expect, it } from 'vitest';
import { liveTape, mergePrints } from './live-reads';

const at = Date.parse('2026-12-04T03:00:00.500Z');
const book = { ch: 'book' as const, bids: [['100', '1'] as const, ['99', '2'] as const], asks: [['101', '3'] as const], at };

describe('the live reads', () => {
  it("the tape takes each live print not yet in it by its time, keeps the read's rows and order, and holds the limit", () => {
    const row = (tradeId: string, tradedAt: string, price = '100') => ({
      tradeId,
      symbol: 'BTC-PERP',
      price,
      amount: '1',
      takerSide: 'buy' as const,
      tradedAt,
    });
    const rows = [row('3', '2026-12-05T10:00:02.000Z'), row('2', '2026-12-05T10:00:01.000Z'), row('1', '2026-12-05T10:00:01.000Z')];
    const live = (tradeId: string, tradedAt: string, price = '101') => ({
      tradeId,
      price,
      amount: '1',
      takerSide: 'sell' as const,
      tradedAt,
    });
    // A new print goes first; one already read is left as the read has it.
    expect(mergePrints(rows, [live('4', '2026-12-05T10:00:03.000Z'), live('3', '2026-12-05T10:00:02.000Z')], 'BTC-PERP', 3)).toEqual([
      { ...live('4', '2026-12-05T10:00:03.000Z'), symbol: 'BTC-PERP' },
      rows[0],
      rows[1],
    ]);
    // A print of the same moment as the newest read goes before it; one older than the newest goes in by its time.
    expect(mergePrints(rows, [live('9', '2026-12-05T10:00:01.000Z')], 'BTC-PERP', 5).map((p) => p.tradeId)).toEqual(['3', '9', '2', '1']);
    expect(mergePrints(rows, [], 'BTC-PERP', 2)).toEqual(rows.slice(0, 2));

    const read = { venueId: 'hl', asOf: '2026-12-05T09:59:00.000Z', test: true, value: rows };
    const tape = liveTape('BTC-PERP', 30);
    expect(tape.channel).toEqual({ ch: 'trades', market: 'BTC-PERP' });
    // trades.live with no print: the rows as read, stamped when it came, so the read counts as live.
    expect(tape.apply(read, { ch: 'trades', prints: [], at })).toEqual({ ...read, asOf: '2026-12-04T03:00:00.500Z' });
    expect(tape.apply(read, book)).toBeUndefined();
  });
});
