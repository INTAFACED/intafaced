import { dayIn } from '../../base/day';
import { worstDayFromBars, type DailyPriceBar } from '../../base/worst-day';
import { describe, expect, it, vi } from 'vitest';
import { encodeCompactMarketDays, type MarketDays } from '@intafaced/contracts/trade-market-days-procedures';
import type { Candle, Known, Market, MarketId, Position, Quote, Trade } from '../../plug';
import { cell } from '../cell';
import { asKnown } from '../market';
import { derive, type Answer, type Get } from '../store';
import type { Untold } from '../trades-of';
import { createMarkets } from './index';
import * as said from './said';
import { DAY, decodeMarketDaysAnswer, HOUR, type Pasts } from './pasts';

const TODAY = Date.UTC(2026, 11, 24);
const NOW = TODAY + 9 * HOUR;
const known = <T>(value: T): Known<T> => ({ is: 'known', value, at: NOW });
const valueOf = <T>(one: Known<T>): T => {
  if (one.is === 'known' || one.is === 'old') return one.value;
  throw new Error(`no value: ${one.is === 'unknown' ? one.why : one.is}`);
};

const market = (id: MarketId, more: Partial<Market> = {}): Market => ({
  id,
  base: id.replace(/^[a-z]+:/, '').replace(/-.*$/, ''),
  quote: 'USDC',
  name: null,
  kind: 'perp',
  group: 'crypto',
  open: true,
  closed: null,
  maxLeverage: 20,
  sizeStep: '0.001',
  priceStep: () => '0.1',
  minValue: '10',
  ...more,
});
const quote = (mark: string, more: Partial<Quote> = {}): Quote => ({
  mark,
  last: null,
  index: mark,
  bid: null,
  ask: null,
  change24h: '0.03',
  high24h: null,
  low24h: null,
  volume24h: '5000000',
  openInterest: null,
  funding: null,
  ...more,
});
/** The last `closes.length` days that are over. */
const days = (closes: readonly (string | null)[]): MarketDays => ({
  firstDay: new Date(TODAY - closes.length * DAY).toISOString(),
  close: [...closes],
  since: '2025-01-01T00:00:00.000Z',
  top: { at: '2026-10-01T00:00:00.000Z', price: '200' },
  weekAgo: null,
});

function shelf(
  markets: readonly Market[],
  quotes: Readonly<Record<MarketId, Quote>>,
  kept: Pasts['days'] = {},
  lines: Pasts['slices'] = {},
  year: readonly DailyPriceBar[] = [],
) {
  const reads = {
    markets: cell<readonly Market[]>(known(markets)),
    quotes: cell<Readonly<Record<MarketId, Quote>>>(known(quotes)),
    prices: { read: () => 'real' as const, watch: () => () => undefined },
    days: { read: (): Answer<Pasts['days']> => ({ value: kept, at: NOW }), watch: () => () => undefined },
    slices: { read: (): Answer<Pasts['slices']> => ({ value: lines, at: NOW }), watch: () => () => undefined },
    candles: () => cell<readonly Candle[]>({ is: 'unknown', why: 'No candles.' }),
    year: () => ({ read: (): Answer<readonly DailyPriceBar[]> => ({ value: year, at: NOW }), watch: () => () => undefined }),
    person: cell<string>(known('first')),
    whose: (get: Get) => valueOf(get(reads.person)),
    positions: cell<readonly Position[]>(known([])),
    trades: cell<readonly Trade[]>(known([])),
    untold: cell<readonly Untold[]>(known([])),
    sold: cell<Readonly<Record<MarketId, string | null>>>(known({})),
    words: { read: () => said, watch: () => () => undefined },
    now: () => NOW,
  };
  return { reads, part: () => createMarkets(reads) };
}
const THREE = [market('BTC-PERP'), market('xyz:GOLD-PERP', { group: 'metal' }), market('NEW-PERP')];

describe('the whole market at once', () => {
  // Catches: the days that are over are worked out once for all answers that hold the same list, so what only looks the same must not get another's figures.
  it('counts a week from the newest answer, and the same closes of other days as other days', () => {
    const closes = Array.from({ length: 40 }, (_, i) => (i % 2 ? '102' : '100'));
    const kept = days(closes);
    const week = { at: new Date(NOW - 7 * DAY).toISOString(), price: '88' };
    const read = (one: MarketDays) =>
      valueOf(
        shelf([market('BTC-PERP')], { 'BTC-PERP': quote('110') }, { 'BTC-PERP': one })
          .part()
          .board.read(),
      ).rows['BTC'];
    expect(read(kept)).toMatchObject({ week: '0.1', month: '0.07843' });
    expect(read({ ...kept, weekAgo: week })).toMatchObject({ week: '0.25', month: '0.07843' });
    expect(read({ ...kept, firstDay: new Date(TODAY - 39 * DAY).toISOString() })).toMatchObject({ month: '0.1' });
  });

  // Catches: a share that shows +8.2% since New York closed with the × of its 24 hours beside it (#19892).
  it('measures a day against a usual one by the move that is shown beside it', () => {
    const closes = Array.from({ length: 40 }, (_, i) => (i % 2 ? '102' : '100'));
    const closed = (at: string) => ({ sinceClose: { at: Date.parse(at), move: '-0.082' } });
    const { part } = shelf(
      [market('NVDA-PERP', { group: 'stock' }), market('AMD-PERP', { group: 'stock' }), market('BTC-PERP')],
      {
        'NVDA-PERP': quote('110', closed('2026-12-23T21:00:00Z')),
        // read at a close long ago: every list shows the 24 hours then
        'AMD-PERP': quote('110', closed('2026-12-18T21:00:00Z')),
        'BTC-PERP': quote('110'),
      },
      { 'NVDA-PERP': days(closes), 'AMD-PERP': days(closes), 'BTC-PERP': days(closes) },
    );
    const { rows } = valueOf(part().board.read());
    expect(['NVDA', 'AMD', 'BTC'].map((id) => [dayIn(rows[id], NOW).move, rows[id]?.usual, rows[id]?.times])).toEqual([
      ['-0.082', '0.02', '4.1'],
      ['0.03', '0.02', '1.5'],
      ['0.03', '0.02', '1.5'],
    ]);
  });

  // Catches: what comes in right after a board was made is never seen, because nothing asks again when its time has passed.
  it('is made at once when it can be, then at most twice a second, and never leaves out the last thing that came', () => {
    vi.useFakeTimers({ now: NOW });
    try {
      const { reads } = shelf([market('BTC-PERP')], { 'BTC-PERP': quote('110') });
      const past = cell<Pasts['days']>({ is: 'loading' });
      const live = createMarkets({ ...reads, days: derive((get) => asKnown(get(past))) });
      const said: (string | null | undefined)[] = [];
      const stop = live.board.watch(() => said.push(valueOf(live.board.read()).rows['BTC']?.week));
      const come = (price: string) =>
        past.set(known({ 'BTC-PERP': { ...days(['100']), weekAgo: { at: new Date(NOW - 7 * DAY).toISOString(), price } } }));
      come('100');
      expect(said).toEqual(['0.1']);
      come('88');
      come('55');
      expect(said).toEqual(['0.1']);
      vi.advanceTimersByTime(500);
      expect(said).toEqual(['0.1', '1']);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  // Catches: a day nobody recorded counted as the day before it or as no move; every figure is still a valid Dec, so types pass.
  it('works out each figure from the closes that are known, and leaves the others open', () => {
    const closes = Array.from({ length: 40 }, (_, i) => (i % 2 ? '102' : '100'));
    const holed = closes.map((close, i) => (i === closes.length - 31 ? null : close));
    const { part } = shelf(
      THREE,
      { 'BTC-PERP': quote('110'), 'xyz:GOLD-PERP': quote('110'), 'NEW-PERP': quote('5', { change24h: null }) },
      { 'BTC-PERP': days(closes), 'xyz:GOLD-PERP': days(holed) },
    );
    const { rows, groups } = valueOf(part().board.read());
    // 30 days before nine in the morning the day that had just ended closed at 102
    expect(rows['BTC']).toMatchObject({ day: '0.03', week: '0.1', month: '0.07843', quarter: null, usual: '0.02', times: '1.5' });
    expect(rows['BTC']).toMatchObject({ top: { price: '200', below: '-0.45' }, range: { low: '100', high: '110' }, like: '1.000' });
    expect(rows['GOLD']).toMatchObject({ month: null, week: '0.1' });
    expect(rows['NEW']).toMatchObject({
      day: null,
      week: null,
      month: null,
      usual: null,
      times: null,
      like: null,
      top: null,
      listed: null,
    });
    expect(rows['NEW']).toMatchObject({ carry: null, counts: false });
    expect(groups.find((one) => one.group === 'all')).toMatchObject({ count: 3, rose: 2, fell: 0, volume: '15000000' });
  });

  // Catches: "Short Bitcoin" opening a sale of the coin while the coin trades more than its future; both markets are a MarketId.
  it('sends a long or a short to the futures market, also where the coin itself trades most, and nowhere when there is none', () => {
    const coin = { kind: 'spot', maxLeverage: null } as const;
    const funding = { rate: '0.0001', everyHours: 1, next: NOW };
    const { part } = shelf(
      [
        market('BTC-USDC', coin),
        market('cash:BTC-PERP'),
        market('BTC-PERP', { maxLeverage: 40 }),
        market('ETH-PERP'),
        market('ETH-USDC', coin),
        market('SOL-USDC', coin),
        market('SOL-PERP', { open: false, closed: 'Trading is paused.' }),
        market('hyna:SOL-PERP'),
        market('ONLY-USDC', coin),
      ],
      {
        'BTC-USDC': quote('100', { volume24h: '9000000' }),
        'BTC-PERP': quote('100', { volume24h: '8000000', funding }),
        'cash:BTC-PERP': quote('100', { volume24h: '10' }),
        'ETH-PERP': quote('4', { volume24h: '9000000' }),
        'ETH-USDC': quote('4', { volume24h: '10' }),
        'SOL-USDC': quote('60', { volume24h: '9000000' }),
        'SOL-PERP': quote('60', { volume24h: '8000000' }),
        'hyna:SOL-PERP': quote('60', { volume24h: '10' }),
        'ONLY-USDC': quote('7'),
      },
    );
    const live = part();
    expect(Object.fromEntries(valueOf(live.assets.read()).map((one) => [one.id, [one.main, one.future]]))).toEqual({
      BTC: ['BTC-USDC', 'BTC-PERP'],
      ETH: ['ETH-PERP', 'ETH-PERP'],
      SOL: ['SOL-USDC', 'hyna:SOL-PERP'],
      ONLY: ['ONLY-USDC', null],
    });
    // what 1,000 dollars long cost a day, and how far it goes, are the future's too
    const { rows } = valueOf(live.board.read());
    expect(rows['BTC']).toMatchObject({ leverage: 40, carry: '2.4' });
    expect(rows['ONLY']).toMatchObject({ leverage: null, carry: null });
  });

  // The first price of a matching spot market can arrive after its future. Buy requires a grouped coin.
  it.each(['BTC-USDC', 'BTC-PERP'])('pairs the first quote for %s without waiting a minute or regrouping on the next tick', (late) => {
    const other = late === 'BTC-USDC' ? 'BTC-PERP' : 'BTC-USDC';
    const { reads, part } = shelf([market('BTC-PERP'), market('BTC-USDC', { kind: 'spot', maxLeverage: null })], { [other]: quote('100') });
    const live = part();
    expect(valueOf(live.assets.read())).toHaveLength(2);
    reads.quotes.set(known({ [other]: quote('100'), [late]: quote('101') }));
    const list = valueOf(live.assets.read());
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ own: 'BTC-USDC', future: 'BTC-PERP' });
    reads.quotes.set(known({ [other]: quote('101'), [late]: quote('101', { volume24h: '1000000000' }) }));
    expect(valueOf(live.assets.read())).toBe(list);
  });

  it('checks namesakes again when old prices become current, without joining unrelated markets', () => {
    const stock = market('xyz:STX-PERP', { group: 'stock' });
    const listed = [stock, market('STX-PERP'), market('STX-USDC', { kind: 'spot', maxLeverage: null })];
    const { reads, part } = shelf(listed, {});
    const tick = (spot: string) => ({ 'xyz:STX-PERP': quote('90'), 'STX-PERP': quote('2'), 'STX-USDC': quote(spot) });
    reads.quotes.set({ is: 'old', value: tick('1'), at: NOW - 10000 });
    const live = part();
    expect(valueOf(live.assets.read())).toHaveLength(3);
    reads.quotes.set(known(tick('2')));
    expect(valueOf(live.assets.read())).toHaveLength(2);
    expect(valueOf(live.asset('STX').read())).toMatchObject({ own: 'STX-USDC', future: 'STX-PERP' });
    expect(valueOf(live.asset('xyz:STX').read())).toMatchObject({ own: null, future: 'xyz:STX-PERP' });
  });

  // Catches: a table that waits for the past or shows an empty market while the exchange is silent; both type-check.
  it('goes on without the past, keeps the last prices, and says so when there never were any', () => {
    const { reads, part } = shelf(THREE, { 'BTC-PERP': quote('110') });
    reads.days.read = () => ({ missing: 'unread', why: 'The past prices could not be read.' });
    const live = part();
    expect(valueOf(live.board.read()).rows['BTC']).toMatchObject({ day: '0.03', week: null });
    // Catches: "No day here can be compared with a usual one yet" about days that are still being read (25 Dec 2026).
    expect(valueOf(live.board.read()).without).toBe('unread');
    expect(
      valueOf(
        shelf(THREE, { 'BTC-PERP': quote('110') })
          .part()
          .board.read(),
      ).without,
    ).toBeUndefined();
    expect(live.facts('BTC').read()).toEqual({ is: 'unknown', why: 'No candles.' });
    reads.quotes.set({ is: 'unknown', why: 'The prices could not be read.' });
    expect(live.board.read().is).toBe('old');

    const silent = part();
    for (const one of [silent.assets, silent.asset('BTC'), silent.moved(), silent.board, silent.paths('1D'), silent.facts('BTC')])
      expect(one.read()).toEqual({ is: 'unknown', why: 'The prices could not be read.' });
    expect(silent.find('btc')).toEqual([]);
  });

  // Catches: a line drawn straight through days nobody recorded, which reads as a real move.
  it('marks the way over a missing day as a gap', () => {
    const closes = ['100', '101', '102', null, null, '105', '106', '107', '108'];
    const { part } = shelf(THREE, { 'BTC-PERP': quote('110') }, { 'BTC-PERP': days(closes) });
    const line = valueOf(part().paths('1W').read())['BTC'] ?? [];
    expect(line.at(-1)?.v).toBeCloseTo(110 / 101 - 1, 6);
    expect(line.filter((point) => point.gap)).toHaveLength(1);
    expect(valueOf(part().paths('1D').read())['BTC']).toEqual([
      { t: 0, v: 0, at: NOW - DAY },
      { t: 1, v: expect.closeTo(0.03, 6), at: NOW, p: 110, gap: true },
    ]);
  });

  // Catches: a high, a low or a volume said of a time nobody recorded, or one in which nobody traded told as unknown; each is still a valid number.
  it('says how far each half hour went, that it stood still where nobody traded, and nothing about the time since it was read', () => {
    // half hours from yesterday 08:30 on: the first began before the day did, nobody traded in six, and the last was still running at 08:50
    const starts = Array.from({ length: 49 }, (_, i) => NOW - DAY - HOUR / 2 + (i * HOUR) / 2).filter((_, i) => i < 10 || i > 15);
    const list = (add: number) => starts.map((_, i) => String(100 + i + add));
    const line = {
      readAt: new Date(NOW - HOUR / 6).toISOString(),
      openAt: starts.map((at) => new Date(at).toISOString()),
      open: list(0),
      high: list(0.7),
      low: list(-0.7),
      close: list(0.5),
      volume: starts.map((_, i) => String(i)),
    };
    const { reads, part } = shelf(THREE, { 'BTC-PERP': quote('150') }, {}, { 'BTC-PERP': line });
    const paths = part().paths('1D');
    const points = valueOf(paths.read())['BTC'] ?? [];
    expect(points[0]).toEqual({ t: 0, v: 0, at: NOW - DAY });
    // the start is what the exchange counts its own change from, so the half hour that ended then isn't told twice
    expect(points[1]).toEqual({ t: expect.any(Number), v: expect.any(Number), at: NOW - DAY + HOUR / 2, p: 101.5 });
    expect(points[2]).toMatchObject({ at: NOW - DAY + HOUR, p: 102.5, h: 102.7, l: 101.3, n: 2 });
    expect(points).toHaveLength(50);
    expect(points.slice(10, 16).map(({ p, h, l, n }) => [p, h, l, n])).toEqual(Array.from({ length: 6 }, () => [109.5, 109.5, 109.5, 0]));
    expect(points.some((one) => one.gap)).toBe(false);
    expect(points.at(-2)).toMatchObject({ at: NOW - HOUR / 6, p: 142.5, h: 142.7, n: 42 });
    expect(points.at(-1)).toEqual({ t: 1, v: expect.closeTo(0.03, 6), at: NOW, p: 150 });
    // another market moved: this line is the same one, so nobody draws it again
    reads.quotes.set(known({ 'BTC-PERP': quote('150'), 'NEW-PERP': quote('5') }));
    expect(valueOf(paths.read())['BTC']).toBe(points);

    // read an hour ago, and nothing since: from there to now nobody knows
    const cut = (all: string[]) => all.slice(0, 41);
    const [open, high, low, close] = [cut(line.open), cut(line.high), cut(line.low), cut(line.close)];
    const old = {
      readAt: new Date(NOW - HOUR).toISOString(),
      openAt: cut(line.openAt),
      open,
      high,
      low,
      close,
      volume: cut(line.volume),
    };
    const late =
      valueOf(
        shelf(THREE, { 'BTC-PERP': quote('150') }, {}, { 'BTC-PERP': old })
          .part()
          .paths('1D')
          .read(),
      )['BTC'] ?? [];
    expect(late.filter((one) => one.gap)).toEqual([{ t: 1, v: expect.any(Number), at: NOW, p: 150, gap: true }]);
  });
});

describe('finding a market', () => {
  const found = (text: string) => {
    const names = ['BTC-PERP', 'NVDA', 'SP500', 'GOLD', 'STX', 'STX-PERP'];
    const all = names.map((id) =>
      id.endsWith('PERP') ? market(id) : market(`xyz:${id}-PERP`, { group: id === 'GOLD' ? 'metal' : 'stock' }),
    );
    const { part } = shelf(all, Object.fromEntries(all.map((one) => [one.id, quote(one.id.startsWith('xyz:STX') ? '90' : '2')])));
    return part()
      .find(text)
      .map((one) => one.asset.id);
  };
  // Catches: the coin STX and the share STX shown as one thing with one price, so that somebody trades the wrong one.
  it('finds what people say, and never makes one thing of a coin and a share with the same letters', () => {
    expect(found('gold')).toEqual(['GOLD']);
    expect(found('S&P 500')).toEqual(['SP500']);
    expect(found('AI chips')).toContain('NVDA');
    expect(found('bitcon')).toEqual(['BTC']);
    expect(found('stx')).toHaveLength(2);
    expect(found('  ')).toEqual([]);
  });
});

// Catches: what a thing is, and the words people say for it, missing for good because the list stood before their file came (#19851).
it('says what a thing is, and finds it by what people call it, as soon as the words are here', () => {
  const { reads } = shelf([market('BTC-PERP')], { 'BTC-PERP': quote('2') });
  let [here, tell]: [typeof said | null, () => void] = [null, () => undefined];
  const words = { read: () => here, watch: (onChange: () => void) => ((tell = onChange), () => undefined) };
  const part = createMarkets({ ...reads, words });
  const heard = vi.fn();
  const stop = part.assets.watch(heard);
  expect(valueOf(part.assets.read())[0]).toMatchObject({ id: 'BTC', name: 'Bitcoin', about: null });
  expect([part.find('bitcoin').length, part.find('xbt').length]).toEqual([1, 0]);
  here = said;
  tell();
  expect(heard).toHaveBeenCalled();
  expect(valueOf(part.assets.read())[0]!.about).toEqual([expect.any(String), expect.any(String)]);
  expect(part.find('xbt').map((one) => one.asset.id)).toEqual(['BTC']);
  stop();
});

// Catches: "Worst day −16.3%" on the page of a coin and 24% for the same coin in the search: one counted to the close, the other to the lowest price.
it('counts the worst day of a coin’s page where the search counts it, from the close before to the lowest price', () => {
  const year = Array.from({ length: 30 }, (_, i): DailyPriceBar => ({
    t: TODAY - (30 - i) * DAY,
    open: '100',
    high: '103',
    low: '98',
    close: '100',
  }));
  year[12] = { ...year[12]!, low: '76', close: '84' };
  year[13] = { ...year[13]!, open: '84', high: '100', low: '83' };
  const kept = { 'BTC-PERP': days(year.map((one) => one.close)) };
  const facts = valueOf(
    shelf(THREE, { 'BTC-PERP': quote('110') }, kept, {}, year)
      .part()
      .facts('BTC')
      .read(),
  );
  expect(facts?.worst).toEqual({ at: year[12]!.t, change: `-${worstDayFromBars(year, NOW).down}` });
  expect(facts?.worst?.change).toBe('-0.24');
  expect(facts?.best).toMatchObject({ at: year[13]!.t, change: worstDayFromBars(year, NOW).up });
});

// Catches: the year gone through again at each price, a tenth of a second on a cheap phone each time.
it('goes through a year of days once, however many prices come', () => {
  let looks = 0;
  const year = Array.from({ length: 365 }, (_, i): DailyPriceBar => ({
    t: TODAY - (364 - i) * DAY,
    open: '100',
    high: '103',
    get low() {
      looks += 1;
      return i === 200 ? '76' : '98';
    },
    close: '100',
  }));
  const { reads, part } = shelf(THREE, { 'BTC-PERP': quote('110') }, { 'BTC-PERP': days(['100']) }, {}, year);
  const facts = part().facts('BTC');
  const stop = facts.watch(() => undefined);
  const once = looks;
  expect(once).toBeGreaterThanOrEqual(365);
  for (let i = 1; i <= 50; i += 1) {
    reads.quotes.set(known({ 'BTC-PERP': quote(`${110 + i}`) }));
    expect(valueOf(facts.read())?.worst?.change).toBe('-0.24');
  }
  stop();
  expect(looks).toBe(once);
});

describe('what one asset did for a person', () => {
  const trade = (result: string) => ({ market: 'BTC-PERP', result }) as Trade;
  const open = (profit: string, paid: Position['paid']) => ({ market: 'BTC-PERP', profit, paid }) as Position;
  // Catches: float sums of money, and "you never traded it" while nobody could look.
  it('adds exactly, names what it could not read, and never says "never traded" without having looked', () => {
    const { reads, part } = shelf(THREE, { 'BTC-PERP': quote('110') });
    const did = part().did('BTC');
    expect(valueOf(did.read())).toBeNull();
    reads.trades.set(known([trade('0.1'), trade('0.2'), trade('-0.05')]));
    reads.positions.set(known([open('1.000000000000000001', { fees: '1', funding: '0.3' })]));
    expect(valueOf(did.read())).toEqual({
      closed: '0.25',
      trades: 3,
      won: 2,
      best: '0.2',
      worst: '-0.05',
    });
    reads.positions.set(known([open('1', null)]));
    expect(valueOf(did.read())?.unread).toBeUndefined();
    reads.untold.set(known([{ market: 'BTC-PERP', at: NOW }]));
    expect(valueOf(did.read())?.unread).toEqual(['trades']);
    reads.untold.set(known([]));
    reads.trades.set(known([]));
    reads.positions.set(known([]));
    // a coin that was only bought and sold has a result too, and one whose cost nobody knows says so
    reads.sold.set(known({ 'BTC-PERP': '-9.421458' }));
    expect(valueOf(did.read())).toMatchObject({ sold: '-9.421458', closed: '0', trades: 0 });
    reads.sold.set(known({ 'BTC-PERP': null }));
    expect(valueOf(did.read())).toMatchObject({ closed: '0', unread: ['coins'] });
    expect(valueOf(did.read())).not.toHaveProperty('sold');
    reads.positions.set({ is: 'unknown', why: 'Sign in to see it.' });
    expect(part().did('BTC').read()).toEqual({ is: 'unknown', why: 'Sign in to see it.' });
  });

  // Catches: a market result outlasting the readings it came from.
  it('the market result follows the portfolio and keeps its value through a refresh', () => {
    const { reads, part } = shelf(THREE, { 'BTC-PERP': quote('110') });
    const did = part().did('BTC');
    const fails = { is: 'unknown', why: 'The exchange isn’t answering right now.' } as const;
    reads.trades.set(known([trade('724.61')]));
    expect(valueOf(did.read())?.closed).toBe('724.61');
    reads.trades.set(fails);
    expect(did.read()).toMatchObject({ is: 'old', value: { closed: '724.61' } });
    // The next portfolio has a different sequence of readings.
    reads.person.set(known('second'));
    expect(did.read()).toEqual(fails);
    reads.trades.set({ is: 'loading' });
    expect(did.read()).toEqual({ is: 'loading' });
    reads.trades.set(known([trade('1')]));
    expect(valueOf(did.read())?.closed).toBe('1');
    // signed out
    reads.person.set(known(''));
    reads.trades.set({ is: 'unknown', why: 'Sign in to see it.' });
    expect(did.read()).toEqual({ is: 'unknown', why: 'Sign in to see it.' });
  });

  // Catches: compact marketDays replies losing null days or tiny decimals when decoded on the client.
  it('decodes compact and legacy marketDays replies identically', () => {
    const sample = days([null, '0.00001234', null, '0.000012', '0', '123456.789']);
    const compact = encodeCompactMarketDays(sample)!;
    expect(decodeMarketDaysAnswer({ kept: true, markets: {}, compact: { 'BTC-PERP': compact } })).toEqual({ 'BTC-PERP': sample });
    expect(decodeMarketDaysAnswer({ kept: true, markets: { 'ETH-PERP': sample }, compact: { 'BTC-PERP': compact } })).toEqual({
      'ETH-PERP': sample,
      'BTC-PERP': sample,
    });
  });
});
