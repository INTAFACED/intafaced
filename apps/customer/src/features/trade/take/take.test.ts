import { describe, expect, it } from 'vitest';
import { parseAmount } from '../../../shared/money';
import type { AccountRecord, VenueApi, VenueFill, VenueMarket, VenueOrder, VenuePosition } from '../venue-api';
import { sizeFromRisk } from '../screen/futures/risk-strip';
import { pack, unpack, type Claim } from './code';
import { offerOf, termsOf, type BestRead } from './plan';
import { foundOf, isLink } from './found';
import { claimOf, lookUp, runsOf, type SharedTrade } from './record';

const OWNER = '0x00000000000000000000000000000000000000aa';
const MARKET = 'ZZZ-PERP';
const T0 = Date.parse('2026-12-20T10:00:00.000Z');

let ids = 0;
const fill = (minute: number, side: 'buy' | 'sell', amount: string, price: string, positionBefore: string): VenueFill => ({
  fillId: `f${ids++}`,
  venueClientOrderId: null,
  symbol: MARKET,
  side,
  price,
  amount,
  role: 'taker',
  venueFee: '1',
  builderFee: '0.5',
  feeAsset: 'USDC',
  realisedPnl: null,
  filledAt: new Date(T0 + minute * 60_000).toISOString(),
  positionBefore,
});
const position = (side: 'long' | 'short', size: string, liquidation = '60') =>
  ({ symbol: MARKET, side, size, entryPrice: '100', liquidationPrice: { known: true, value: liquidation } }) as VenuePosition;
const exit = (role: 'stop_loss' | 'take_profit', price: string, remaining: string) =>
  ({
    symbol: MARKET,
    side: 'sell',
    reduceOnly: true,
    remaining,
    trigger: { price, source: 'mark', role, state: 'waiting', triggeredAt: null, failure: null },
  }) as VenueOrder;
const record = (fills: VenueFill[], positions: VenuePosition[] = [], openOrders: VenueOrder[] = []): AccountRecord => ({
  fills,
  positions,
  openOrders,
});
const shared = (fills: VenueFill[]): Claim => claimOf(runsOf(fills, MARKET).at(-1)!, { venue: 'v', owner: OWNER });

const OPENED = [fill(0, 'buy', '2', '100', '0'), fill(0, 'buy', '2', '102', '2')];
const HELD = record(OPENED, [position('long', '4')], [exit('stop_loss', '90', '4'), exit('take_profit', '130', '4')]);

describe('a shared trade', () => {
  // Catches: a link whose numbers were edited shown as a real trade; no schema can tell a made-up entry from the exchange's.
  it('is shown from the exchange’s record only, and a changed link never is', () => {
    const claim = shared(OPENED);
    expect(claim).toMatchObject({ side: 'long', size: '4', entry: '101', exit: null, openedAt: T0 });
    expect(unpack(pack(claim))).toEqual(claim);
    expect(lookUp(claim, HELD)).toMatchObject({
      is: 'trade',
      trade: { size: '4', entry: '101', closedAt: null, since: null, stop: { price: '90', part: null, late: false }, target: '130' },
    });
    // Catches: a stop the exchange can't reach shown to other people as the trade's protection.
    const late = record(OPENED, [position('long', '4', '91')], [...HELD.openOrders]);
    expect(lookUp(claim, late)).toMatchObject({ trade: { stop: { price: '90', late: true } } });
    const changed: Partial<Claim>[] = [
      { size: '40' },
      { entry: '80' },
      { side: 'short' },
      { openedAt: T0 + 1 },
      { market: 'YYY-PERP' },
      { exit: '150' },
    ];
    for (const change of changed) expect(lookUp({ ...claim, ...change }, HELD), JSON.stringify(change)).toEqual({ is: 'not_on_record' });
    expect(unpack(pack(claim).slice(0, -3))).toBeNull();
    expect(unpack(`${pack(claim)}A`)).toBeNull();
  });

  // Catches: a sender who added, took money off or lost after sharing still shown as the trade they shared.
  it('says what the sender did after sharing it, and how it ended, a loss after fees included', () => {
    const claim = shared(OPENED);
    const more = [...OPENED, fill(5, 'sell', '1', '110', '4'), fill(6, 'buy', '3', '106', '3')];
    expect(lookUp(claim, record(more, [position('long', '6')]))).toMatchObject({
      is: 'trade',
      trade: { size: '6', entry: '103.5', since: { added: '3', closed: '1' }, stop: null, target: null },
    });
    // Out at the entry and into a short in one fill: the price made nothing, the fees make it a loss.
    const out = [...OPENED, fill(9, 'sell', '6', '101', '4')];
    const ended = lookUp(claim, record(out, [position('short', '2')]));
    expect(ended).toMatchObject({ is: 'trade', trade: { closedAt: out[2]!.filledAt, size: '4', exit: '101', afterFees: true } });
    // 1.5 for each opening fill and four sixths of the closing one, of the 404 it cost.
    expect(ended.is === 'trade' && Number(ended.trade.result)).toBeCloseTo(-4 / 404, 12);
  });

  // Catches: figures worked out over a missing fill, or over positions and fills read at two moments, shown as a trade.
  it('is not shown while the record has a gap or disagrees with itself', () => {
    const claim = shared(OPENED);
    const gap = [...OPENED, fill(5, 'sell', '1', '110', '3')];
    expect(lookUp(claim, record(gap, [position('long', '2')]))).toEqual({ is: 'unread' });
    expect(lookUp(claim, record(OPENED, [position('long', '3')]))).toEqual({ is: 'unread' });
    expect(lookUp(claim, record(OPENED))).toEqual({ is: 'unread' });
  });
});

describe('taking it', () => {
  const market = { tickSize: '0.1', lotSize: '0.001', mark: { known: false } } as VenueMarket;
  const at = (bid: string, ask: string): BestRead => ({
    venueId: 'v',
    value: { symbol: MARKET, bid, ask },
    asOf: new Date(T0).toISOString(),
    slippageCapBps: { known: false },
  });
  const offer = (side: 'long' | 'short', stop: string, target: string | null, bid: string, ask: string) =>
    offerOf({ side, entry: '100', stop, target, best: at(bid, ask), market });

  // Catches: a trade offered after it has run, or after it has nearly failed; and a limit past the quarter.
  it('is offered within a quarter of the way to the stop, or to the target when that is nearer, and not past it', () => {
    expect(offer('long', '90', null, '102.3', '102.4')).toEqual({ is: 'open', limit: '102.5' });
    expect(offer('long', '90', null, '102.5', '102.6')).toEqual({ is: 'too_late' });
    expect(offer('long', '90', null, '97.3', '97.4')).toEqual({ is: 'too_late' });
    expect(offer('long', '90', '104', '100.9', '101')).toEqual({ is: 'open', limit: '101' });
    expect(offer('long', '90', '104', '101', '101.1')).toEqual({ is: 'too_late' });
    expect(offer('short', '110.3', null, '97.5', '97.6')).toEqual({ is: 'open', limit: '97.5' });
    expect(offer('short', '110.3', null, '97.4', '97.5')).toEqual({ is: 'too_late' });
    expect(offer('long', '101', null, '100', '100.1')).toEqual({ is: 'too_late' });
  });

  // Catches: "the price has moved too far" for a trade whose stop was moved to its entry, however little the price moved.
  it('says that their stop stands at their entry, and offers no order without a loss to size it by', () => {
    const theirs = (side: 'long' | 'short', stop: string) =>
      termsOf({ side, entry: '100', stop: { price: stop }, target: null } as SharedTrade, '', market, at('100', '100.1'));
    for (const [side, stop] of [
      ['long', '100'],
      ['long', '101'],
      ['short', '99.5'],
    ] as const)
      expect(theirs(side, stop)).toMatchObject({ offer: { is: 'stop_at_entry' }, limit: null });
    expect(theirs('long', '90').offer).toMatchObject({ is: 'open' });
  });

  // Catches: a size counted from the price on the screen, or without a fee, that loses more than the reader typed.
  it('never loses more than typed when it fills at the worst price and the stop fills at its own, fees included', () => {
    const fees = { venueInBps: '4.5', venueOutBps: '4.5', builderBps: '2.5' };
    const amount = parseAmount;
    const BPS = amount('10000');
    for (const [side, stop, target] of [
      ['long', '90', '104'],
      ['long', '99.7', null],
      ['short', '100.9', '80'],
    ] as const) {
      const offered = offer(side, stop, target, '100', '100');
      if (offered.is !== 'open') throw new Error(`${side} ${stop} was not offered`);
      for (const risk of ['1', '7.77', '25', '1234.56']) {
        const sized = sizeFromRisk({
          risk,
          entry: offered.limit,
          stop,
          mark: null,
          lot: market.lotSize,
          side: side === 'long' ? 'buy' : 'sell',
          fees,
          minNotional: null,
        });
        if (!sized.ok) throw new Error(sized.reason);
        const [size, from, to] = [amount(sized.size), amount(offered.limit), amount(stop)];
        const moved = from > to ? from - to : to - from;
        const lost = size * (moved * BPS + (from + to) * amount('7'));
        expect(lost <= amount(risk) * BPS * amount('1'), `${side} ${stop} ${risk}`).toBe(true);
      }
    }
  });
});

describe('a link that holds only prices', () => {
  const HERE = { here: 'v', fresh: true };
  const NOBODY = new Proxy({} as VenueApi, {
    get: () => () => {
      throw new Error('asked for somebody’s record');
    },
  });

  // Catches: today's app telling a visitor that such a link was changed, and an amount or a sender that nobody named.
  it('is a trade by itself, asks for nobody’s record, and is taken by the same rules', async () => {
    const code = 'i1~ZZZ-PERP~long~100~90~130';
    expect(isLink(code)).toBe(true);
    const found = await foundOf(NOBODY, code, HERE);
    expect(found).toMatchObject({
      ok: true,
      data: {
        is: 'trade',
        own: false,
        owner: null,
        trade: { market: MARKET, side: 'long', entry: '100', stop: { price: '90' }, target: '130' },
      },
    });
  });
  it('is no link once anything was added to it or cut off', () => {
    for (const code of ['i1~ZZZ-PERP~long~100~90~130~5000', 'i1~ZZZ-PERP~long~100~90', 'i1~ZZZ-PERP~long~100~90~80'])
      expect(isLink(code), code).toBe(false);
  });
});
