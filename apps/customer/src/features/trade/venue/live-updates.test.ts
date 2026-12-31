import { describe, expect, it } from 'vitest';
import type { AsOf, VenueMarket } from '../venue-api';
import { LIVE_MARKS_REFRESH_MS, liveBook, liveCandles, liveMarks } from './live-updates';

function market(symbol: string, mark: string | null, kind: 'perpetual' | 'spot' = 'perpetual'): VenueMarket {
  return {
    symbol,
    kind,
    baseAsset: symbol.replace(/-.*$/, ''),
    quoteAsset: 'USDC',
    orderTypes: ['limit', 'market'],
    timeInForce: ['GTC', 'IOC', 'ALO'],
    marginModes: kind === 'perpetual' ? ['cross', 'isolated'] : [],
    maxLeverageBps: kind === 'perpetual' ? 200_000 : null,
    tickSize: '0.1',
    lotSize: '0.001',
    makerFeeBps: { known: true, value: '1' },
    takerFeeBps: { known: true, value: '3.5' },
    listedBy: { known: false },
    oracleRule: { known: false },
    markRule: { known: true, value: 'live mark' },
    tradingHours: { known: false },
    feed: { known: false },
    session: { known: false },
    contractSize: { known: true, value: '1' },
    mark: mark === null ? { known: false } : { known: true, value: mark },
    funding: { known: false },
  };
}

function listing(rows: VenueMarket[], asOf = '2026-12-25T00:00:00.000Z'): AsOf<VenueMarket[]> {
  return { venueId: 'practice', asOf, value: rows };
}

describe('liveMarks', () => {
  it('patches snapshot and delta marks with exact decimal strings while keeping unchanged markets identical', () => {
    const live = liveMarks();
    expect(live.channel).toEqual({ ch: 'marks' });
    expect(live.refreshMs).toBe(LIVE_MARKS_REFRESH_MS);

    const btc = market('BTC-PERP', '95000.5');
    const eth = market('ETH-PERP', '3200.25');
    const spot = market('BTC-USDC', null, 'spot');
    const initial = listing([btc, eth, spot]);

    const t1 = Date.parse('2026-12-25T00:00:01.000Z');
    const snap = live.apply(initial, {
      ch: 'marks',
      whole: true,
      marks: new Map([
        ['BTC-PERP', '95001.123456789012345678'],
        ['ETH-PERP', '3200.25'],
      ]),
      at: t1,
    });
    expect(snap).toBeDefined();
    expect(snap!.asOf).toBe('2026-12-25T00:00:01.000Z');
    expect(snap!.value[0]?.mark).toEqual({ known: true, value: '95001.123456789012345678' });
    expect(snap!.value[1]).toBe(eth);
    expect(snap!.value[2]).toBe(spot);

    const t2 = Date.parse('2026-12-25T00:00:01.500Z');
    const delta = live.apply(snap!, {
      ch: 'marks',
      whole: false,
      marks: new Map([['ETH-PERP', '0.000000123456789012']]),
      at: t2,
    });
    expect(delta).toBeDefined();
    expect(delta!.asOf).toBe('2026-12-25T00:00:01.500Z');
    expect(delta!.value[0]).toBe(snap!.value[0]);
    expect(delta!.value[1]?.mark).toEqual({ known: true, value: '0.000000123456789012' });
    expect(delta!.value[2]).toBe(spot);
  });

  it('preserves value array identity when no mark changed and on empty delta heartbeats', () => {
    const live = liveMarks();
    const initial = listing([market('BTC-PERP', '95000')]);

    const same = live.apply(initial, {
      ch: 'marks',
      whole: true,
      marks: new Map([['BTC-PERP', '95000']]),
      at: Date.parse('2026-12-25T00:00:05.000Z'),
    });
    expect(same?.value).toBe(initial.value);
    expect(same?.asOf).toBe('2026-12-25T00:00:05.000Z');

    const heartbeat = live.apply(initial, {
      ch: 'marks',
      whole: false,
      marks: new Map(),
      at: Date.parse('2026-12-25T00:00:10.000Z'),
    });
    expect(heartbeat?.value).toBe(initial.value);
    expect(heartbeat?.asOf).toBe('2026-12-25T00:00:10.000Z');
  });

  it('refuses empty snapshots, wrong channels, and unmatched symbols so fallback polling stays active', () => {
    const live = liveMarks();
    const initial = listing([market('BTC-PERP', '95000')]);

    expect(live.apply(initial, { ch: 'marks', whole: true, marks: new Map(), at: Date.parse('2026-12-25T00:00:05.000Z') })).toBeUndefined();
    expect(
      live.apply(initial, {
        ch: 'marks',
        whole: true,
        marks: new Map([['UNKNOWN-PERP', '1']]),
        at: Date.parse('2026-12-25T00:00:05.000Z'),
      }),
    ).toBeUndefined();
    expect(live.apply(initial, { ch: 'book', bids: [], asks: [], at: Date.parse('2026-12-25T00:00:05.000Z') })).toBeUndefined();
  });

  // Catches: an older price put into a newer listing, under the listing's own newer time, so that nothing shows it went back.
  it('refuses a mark from before the listing, or from before the last one in it', () => {
    const live = liveMarks();
    const initial = listing([market('BTC-PERP', '95000'), market('ETH-PERP', '3200')], '2026-12-25T00:01:00.000Z');
    const from = (iso: string, mark: string) =>
      ({ ch: 'marks', whole: false, marks: new Map([['BTC-PERP', mark]]), at: Date.parse(iso) }) as const;
    expect(live.apply(initial, from('2026-12-25T00:00:30.000Z', '94000'))).toBeUndefined();
    const moved = live.apply(initial, from('2026-12-25T00:01:02.000Z', '95002'))!;
    expect(moved.value[0]?.mark).toEqual({ known: true, value: '95002' });
    expect(live.apply(moved, from('2026-12-25T00:01:01.000Z', '95001'))).toBeUndefined();

    // Gathered marks each keep their own moment: one that is newer doesn't take an older one along.
    const gathered = live.apply(initial, {
      ch: 'marks',
      whole: true,
      marks: new Map([
        ['BTC-PERP', '94000'],
        ['ETH-PERP', '3300'],
      ]),
      times: new Map([
        ['BTC-PERP', Date.parse('2026-12-25T00:00:30.000Z')],
        ['ETH-PERP', Date.parse('2026-12-25T00:01:05.000Z')],
      ]),
      at: Date.parse('2026-12-25T00:01:05.000Z'),
    })!;
    expect(gathered.value.map((row) => row.mark)).toEqual([
      { known: true, value: '95000' },
      { known: true, value: '3300' },
    ]);
  });

  // Catches: a market whose feed is gone keeps its last price under a time that the other markets renew each second.
  it('takes back the mark of a market the stream dropped, until a newer listing with a live feed has one', () => {
    const live = liveMarks();
    const feed = (state: 'live' | 'stale'): VenueMarket['feed'] => ({
      known: true,
      value: { state, lastOracleUpdateAt: '2026-12-25T00:00:00.000Z', staleRule: { known: false } },
    });
    const btc = (state: 'live' | 'stale') => ({ ...market('BTC-PERP', '95000'), feed: feed(state) });
    const dropped = {
      ch: 'marks',
      whole: true,
      marks: new Map([
        ['BTC-PERP', null],
        ['ETH-PERP', '3201'],
      ]),
      at: Date.parse('2026-12-25T00:01:00.000Z'),
    } as const;
    const marksIn = (row: VenueMarket, asOf: string) => {
      const read = listing([row, market('ETH-PERP', '3200')], asOf);
      return (live.apply(read, dropped) ?? read).value.map((one) => (one.mark.known ? one.mark.value : null));
    };
    expect(marksIn(btc('live'), '2026-12-25T00:00:59.000Z')).toEqual([null, '3201']);
    expect(marksIn(btc('stale'), '2026-12-25T00:01:30.000Z')).toEqual([null, '3200']);
    expect(marksIn(btc('live'), '2026-12-25T00:01:30.000Z')).toEqual(['95000', '3200']);
  });
});

describe('liveBook.seed', () => {
  it('bootstraps exact decimal depth from a non-empty WS book snapshot and refuses empty or unrelated frames', () => {
    const live = liveBook('BTC-PERP', 2);
    const t = Date.parse('2026-12-25T10:00:00.000Z');
    const seeded = live.seed?.({
      ch: 'book',
      bids: [
        ['59999.5', '1.25'],
        ['59999', '2.5'],
        ['59998', '5'],
      ],
      asks: [['60000.5', '0.75']],
      at: t,
    });
    expect(seeded).toEqual({
      asOf: '2026-12-25T10:00:00.000Z',
      value: {
        symbol: 'BTC-PERP',
        bids: [
          { price: '59999.5', amount: '1.25' },
          { price: '59999', amount: '2.5' },
        ],
        asks: [{ price: '60000.5', amount: '0.75' }],
      },
    });
    expect(Object.hasOwn(seeded ?? {}, 'venueId')).toBe(false);
    expect(Object.hasOwn(seeded ?? {}, 'test')).toBe(false);
    expect(live.seed?.({ ch: 'book', bids: [], asks: [], at: t })).toBeUndefined();
    expect(live.seed?.({ ch: 'trades', prints: [], at: t })).toBeUndefined();
  });
});

// Catches: the first live tick making a chart appear current while whole minutes of its history are still missing.
it('keeps asking for the missing window without skipping straight to a live candle', () => {
  const live = liveCandles('BTC-PERP', '5m', 240)!;
  const at = Date.parse('2026-12-25T00:00:00.000Z');
  const row = { openAt: new Date(at).toISOString(), openPrice: '1', highPrice: '1', lowPrice: '1', closePrice: '1', baseVolume: '1' };
  const read = { venueId: 'practice', test: true, asOf: row.openAt, value: [row] };
  const held = { ...read, catchingUp: true as const };
  const now = at + 900_000;
  const tick = { ch: 'candles' as const, at: now, candle: { t: now, o: '2', h: '2', l: '2', c: '2', v: '1' } };
  expect(live.unsettled?.(held)).toBe(true);
  expect(live.skips?.(held, tick)).toBe(false);
  expect(live.apply(held, tick)).toBeUndefined();
  expect(live.unsettled?.(read)).toBe(false);
  expect(live.skips?.(read, tick)).toBe(true);
});
