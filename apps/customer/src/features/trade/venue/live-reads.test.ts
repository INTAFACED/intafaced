import { describe, expect, it } from 'vitest';
import { liveBest, liveBook, liveCandles, liveTape, mergePrints, withLiveCandle } from './live-reads';

const at = Date.parse('2026-12-04T03:00:00.500Z');
const book = { ch: 'book' as const, bids: [['100', '1'] as const, ['99', '2'] as const], asks: [['101', '3'] as const], at };
const candle = (t: string, c: string) => ({ openAt: t, openPrice: '1', highPrice: '2', lowPrice: '0.5', closePrice: c, baseVolume: '9' });

describe('the live reads', () => {
  it("the book takes the stream's levels to its depth, keeps the door's fields, and is stamped when it came", () => {
    const read = {
      venueId: 'hl',
      asOf: '2026-12-04T02:59:58.000Z',
      test: true,
      value: { symbol: 'BTC-PERP', bids: [], asks: [], sequence: 3 },
    };
    expect(liveBook('BTC-PERP', 1).apply(read, book)).toEqual({
      venueId: 'hl',
      test: true,
      asOf: '2026-12-04T03:00:00.500Z',
      value: { symbol: 'BTC-PERP', bids: [{ price: '100', amount: '1' }], asks: [{ price: '101', amount: '3' }] },
    });
  });

  it("best prices are the live book's top, the owner's protections as the door read them; an empty side is blank", () => {
    const read = {
      venueId: 'hl',
      asOf: '2026-12-04T02:59:58.000Z',
      value: { symbol: 'BTC-PERP', bid: '98', ask: '102' },
      slippageCapBps: { known: true as const, value: '50' },
    };
    expect(liveBest('BTC-PERP').apply(read as never, { ...book, asks: [] })).toMatchObject({
      asOf: '2026-12-04T03:00:00.500Z',
      value: { symbol: 'BTC-PERP', bid: '100', ask: null },
      slippageCapBps: { known: true, value: '50' },
    });
  });

  it('a live candle replaces the one with its open time, adds a later one and drops the oldest past the limit', () => {
    const rows = [candle('2026-12-04T02:45:00.000Z', '1'), candle('2026-12-04T03:00:00.000Z', '1.2')];
    const update = (t: string, c: string) => ({
      ch: 'candles' as const,
      candle: { t: Date.parse(t), o: '1', h: '2', l: '0.5', c, v: '9' },
      at,
    });
    expect(withLiveCandle(rows, update('2026-12-04T03:00:00.000Z', '1.3'), 2)).toEqual([
      rows[0],
      candle('2026-12-04T03:00:00.000Z', '1.3'),
    ]);
    expect(withLiveCandle(rows, update('2026-12-04T03:15:00.000Z', '1.4'), 2)).toEqual([
      rows[1],
      candle('2026-12-04T03:15:00.000Z', '1.4'),
    ]);
    expect(withLiveCandle(rows, update('2026-12-04T02:30:00.000Z', '9'), 2)).toBeUndefined();
  });

  // Catches: a live candle joined on after a gap, which the chart then fills with bars that never traded; each candle is well formed.
  it('knows a candle that leaves a hole after the last one held from the next one in line', () => {
    const read = { value: [candle('2026-12-04T03:00:00.000Z', '1')] } as never;
    const skips = (t: string) =>
      liveCandles('BTC-PERP', '15m', 240)!.skips!(read, {
        ch: 'candles',
        candle: { t: Date.parse(t), o: '1', h: '2', l: '0.5', c: '1', v: '9' },
        at,
      });
    expect([skips('2026-12-04T03:00:00.000Z'), skips('2026-12-04T03:15:00.000Z'), skips('2026-12-04T03:30:00.000Z')]).toEqual([
      false,
      false,
      true,
    ]);
  });

  it('an interval the stream does not carry stays on its poll', () => {
    expect(liveCandles('BTC-PERP', '1w', 240)).toBeUndefined();
    expect(liveCandles('BTC-PERP', '15m', 240)?.channel).toEqual({ ch: 'candles', market: 'BTC-PERP', interval: '15m' });
  });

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
    expect(mergePrints(rows, [live('4', '2026-12-05T10:00:03.000Z'), live('3', '2026-12-05T10:00:02.000Z')], 'BTC-PERP', 3)).toEqual([
      { ...live('4', '2026-12-05T10:00:03.000Z'), symbol: 'BTC-PERP' },
      rows[0],
      rows[1],
    ]);
    expect(mergePrints(rows, [live('9', '2026-12-05T10:00:01.000Z')], 'BTC-PERP', 5).map((p) => p.tradeId)).toEqual(['3', '9', '2', '1']);
    expect(mergePrints(rows, [], 'BTC-PERP', 2)).toEqual(rows.slice(0, 2));

    const read = { venueId: 'hl', asOf: '2026-12-05T09:59:00.000Z', test: true, value: rows };
    const tape = liveTape('BTC-PERP', 30);
    expect(tape.channel).toEqual({ ch: 'trades', market: 'BTC-PERP' });
    expect(tape.apply(read, { ch: 'trades', prints: [], at })).toEqual({ ...read, asOf: '2026-12-04T03:00:00.500Z' });
    expect(tape.apply(read, book)).toBeUndefined();
  });
});
