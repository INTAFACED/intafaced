import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Candle, Known, Draft, Live, Market, Plug, Reviewed, Step } from '../../../plug.ts';
import type { PastCandle, PastPart } from '../../../plug/past.ts';
import { lasts } from '../chart/steps.ts';
import { PastAccount, START } from './account.ts';
import { createPastDesk, drawnUntil } from './past-plug.ts';
import { Tape } from './tape.ts';

const H = 3_600_000,
  /** Monday 4 January 2027, 00:00 UTC. */ T0 = Date.UTC(2027, 0, 4),
  NOW = T0 + 60 * 24 * H;
/** A price that says its own time: nothing later can stand on the screen without being a higher number. */
const priceAt = (t: number): number => 1000 + (t - T0) / H;
const candle = (t: number, step: Step): PastCandle => {
  const o = priceAt(t),
    c = priceAt(t + lasts(step));
  return { t, o: String(o), h: String(c), l: String(o), c: String(c), v: '1' };
};
const source = (over: Partial<PastPart> = {}): PastPart => ({
  page: async (_market, step, before) => {
    const ms = lasts(step),
      end = Math.ceil(before / ms) * ms;
    // As the exchange does, it hands over the open one too.
    return Array.from({ length: 720 }, (_, i) => candle(end - (720 - i) * ms, step)).filter((c) => c.t < before && c.t <= NOW);
  },
  ...over,
});
/** Answers that stand ready are taken in turns of their own. */
const soon = async (): Promise<void> => {
  for (let i = 0; i < 60; i++) await Promise.resolve();
};
const rows = (live: Live<readonly Candle[]>): readonly Candle[] => {
  const now = live.read();
  return 'value' in now ? now.value : [];
};
const highest = (list: readonly Candle[]): number => Math.max(...list.flatMap((c) => [c.o, c.h, c.l, c.c]));

describe('what may be seen', () => {
  it('shows nothing that closed after the moment, on any interval, while it stands and while it plays', async () => {
    // Catches: a later price in a wide candle that was still open then, or in a market that was opened for the first time halfway.
    const at = T0 + 30 * H,
      tape = new Tape(source(), 'BTC-PERP', '1h', at, () => NOW),
      all = (['1h', '4h', '1d', '5m'] as const).map((step) => tape.candles('BTC-PERP', step));
    await soon();
    for (let i = 0; i < 400; i++) {
      for (const live of [...all, tape.candles('ETH-PERP', '1h')]) expect(highest(rows(live))).toBeLessThanOrEqual(priceAt(tape.at));
      expect(Number(tape.price('BTC-PERP') ?? 0)).toBeLessThanOrEqual(priceAt(tape.at));
      expect(Number(tape.day('BTC-PERP').high ?? 0)).toBeLessThanOrEqual(priceAt(tape.at));
      if (!tape.on(tape.at + H, () => {})) await soon();
    }
    expect(tape.at).toBeGreaterThan(at + 300 * H);
  });
  it('builds the wide candle that is open out of the hours that closed in it', async () => {
    // Catches: a day that is missing until it ends, or one that already has its later high.
    const tape = new Tape(source(), 'BTC-PERP', '1h', T0 + 30 * H, () => NOW),
      days = tape.candles('BTC-PERP', '1d');
    await soon();
    expect(rows(days).at(-1)).toMatchObject({
      t: T0 + 24 * H,
      o: priceAt(T0 + 24 * H),
      h: priceAt(T0 + 30 * H),
      c: priceAt(T0 + 30 * H),
      v: 6,
    });
    tape.on(T0 + 48 * H, () => {});
    expect(rows(days).at(-1)).toMatchObject({ t: T0 + 24 * H, c: priceAt(T0 + 48 * H) });
  });
  it('waits for the closed candles of a wide chart before it shows the open one', async () => {
    // Catches: a chart with one single candle, as if the market had begun just now.
    const pages = source(),
      tape = new Tape(
        source({ page: async (m, step, before) => (step === '1d' ? null : pages.page(m, step, before)) }),
        'BTC-PERP',
        '1h',
        T0 + 30 * H,
        () => NOW,
      ),
      days = tape.candles('BTC-PERP', '1d');
    await soon();
    expect(tape.price('BTC-PERP')).not.toBeNull();
    expect(days.read()).toMatchObject({ is: 'loading' });
  });
  it('ends at the last candle that has closed and never shows the one that runs now', async () => {
    // Catches: playing on into a candle that changes while it is looked at.
    const now = T0 + 40.5 * H,
      tape = new Tape(source(), 'BTC-PERP', '1h', T0 + 38 * H, () => now);
    tape.price('BTC-PERP');
    await soon();
    expect(tape.on(T0 + 39 * H, () => {})).toBe(true);
    expect(tape.on(T0 + 40 * H, () => {})).toBe(true);
    expect(tape.over).toBe(true);
    expect(tape.on(T0 + 41 * H, () => {})).toBe(false);
  });
  it('goes on in steps longer than what it read ahead', async () => {
    // Catches: four hours at a time on a chart of minutes, where every press after the first did nothing.
    const tape = new Tape(source(), 'BTC-PERP', '1m', T0 + 30 * H, () => NOW);
    tape.price('BTC-PERP');
    await soon();
    for (let i = 1; i <= 10; i++) {
      if (!tape.on(T0 + (30 + 4 * i) * H, () => {})) await soon();
      tape.on(T0 + (30 + 4 * i) * H, () => {});
      expect(tape.at).toBe(T0 + (30 + 4 * i) * H);
    }
  });
  it('waits for a market that holds something, so that no candle passes its stop unseen', async () => {
    // Catches: a stop in a second market that never fills because its candles came a moment later; and the old price of such a market as if of now.
    let late = false;
    const pages = source(),
      tape = new Tape(
        source({ page: (m, step, b) => (late && m === 'ETH-PERP' ? Promise.resolve(null) : pages.page(m, step, b)) }),
        'BTC-PERP',
        '1h',
        T0 + 30 * H,
        () => NOW,
      ),
      met: number[] = [],
      on = (to: number, held: readonly string[]): boolean => tape.on(to, (m, c) => void (m === 'ETH-PERP' && met.push(c.t)), held);
    tape.price('BTC-PERP');
    tape.price('ETH-PERP');
    await soon();
    late = true;
    expect(on(T0 + 400 * H, ['ETH-PERP'])).toBe(false);
    await soon();
    expect(on(T0 + 400 * H, ['ETH-PERP'])).toBe(false);
    expect(on(T0 + 400 * H, [])).toBe(true);
    expect(tape.price('ETH-PERP')).toBeNull();
    const other = new Tape(pages, 'BTC-PERP', '1h', T0 + 30 * H, () => NOW);
    other.price('ETH-PERP');
    await soon();
    for (let i = 0; i < 2; i++) if (!other.on(T0 + 400 * H, (m, c) => void (m === 'ETH-PERP' && met.push(c.t)), ['ETH-PERP'])) await soon();
    other.on(T0 + 400 * H, (m, c) => void (m === 'ETH-PERP' && met.push(c.t)), ['ETH-PERP']);
    expect(met.slice(-370)).toEqual(Array.from({ length: 370 }, (_, i) => T0 + (30 + i) * H));
  });
  it('asks again when no answer came, and says when the exchange keeps nothing that old', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'], shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    // Catches: an empty chart that says nothing.
    const none = new Tape(source({ page: async () => [] }), 'BTC-PERP', '1m', T0, () => NOW).candles('BTC-PERP', '1m');
    await soon();
    expect(none.read()).toMatchObject({ is: 'unknown', why: expect.stringContaining('keeps no candles') as string });
    const late = new Tape(source({ page: async () => null }), 'BTC-PERP', '1m', T0, () => NOW).candles('BTC-PERP', '1m');
    await soon();
    // Once isn't late: a page that nobody asked for lately takes the exchange a moment.
    expect(late.read()).toMatchObject({ is: 'loading' });
    await vi.advanceTimersByTimeAsync(1_300);
    expect(late.read()).toMatchObject({ is: 'unknown', why: 'The candles are late. We keep asking.' });
  });
  it('hands out the candles of all markets in the order of time', async () => {
    // Catches: a hedge that is liquidated in a long step because its other side still stood at the price from before.
    const tape = new Tape(source(), 'BTC-PERP', '1h', T0 + 30 * H, () => NOW),
      met: number[] = [];
    tape.price('BTC-PERP');
    tape.price('ETH-PERP');
    await soon();
    expect(tape.on(T0 + 34 * H, (_, c) => void met.push((c.t - T0) / H), ['ETH-PERP'])).toBe(true);
    expect(met).toEqual([30, 30, 31, 31, 32, 32, 33, 33]);
  });
  it('leaves out a drawing that stands on a later candle', () => {
    // Catches: a line between next week's highs, which tells where they are.
    const old = {
        id: 'a',
        shape: 'line',
        at: [
          { t: 1, p: 1 },
          { t: 5, p: 1 },
        ],
      } as const,
      next = {
        id: 'b',
        shape: 'line',
        at: [
          { t: 1, p: 1 },
          { t: 15, p: 1 },
        ],
      } as const;
    expect(drawnUntil([old, next], 10)).toEqual([old]);
  });
});

const terms = { maxLeverage: 40, lot: '0.001', costs: { maker: '0', taker: '0' } };
const open = (over: Partial<Extract<Parameters<PastAccount['decide']>[0], { kind: 'open' }>> = {}) =>
  ({
    kind: 'open',
    symbol: 'BTC-PERP',
    side: 'long',
    size: '1',
    orderType: 'market',
    price: null,
    leverage: 10,
    stopPrice: '95',
    targetPrice: '110',
    reduceOnly: false,
    ...over,
  }) as const;
const bar = (o: string, h: string, l: string, c: string): PastCandle => ({ t: 5, o, h, l, c, v: '1' });
const fresh = (price = '100', its = terms): PastAccount => {
  const it = new PastAccount(() => its);
  it.sees('BTC-PERP', price);
  return it;
};

describe('the practice account', () => {
  it('takes the stop where a candle reached both, and the target where it reached only that', () => {
    // Catches: a practice that wins trades nobody can say were won.
    const both = fresh();
    both.decide(open(), 1);
    both.meets('BTC-PERP', bar('100', '111', '94', '108'), 5);
    expect(both.trades[0]).toMatchObject({ result: '-5', ended: 'stop', exit: '95' });
    const won = fresh();
    won.decide(open(), 1);
    won.meets('BTC-PERP', bar('100', '111', '96', '108'), 5);
    expect(won.trades[0]).toMatchObject({ result: '10', ended: 'target', exit: '110' });
    expect(won.orders).toEqual([]);
  });
  it('fills a stop that the price jumped over where the candle opened', () => {
    // Catches: a loss that looks smaller than it would have been.
    const it_ = fresh();
    it_.decide(open(), 1);
    it_.meets('BTC-PERP', bar('90', '92', '88', '91'), 5);
    expect(it_.trades[0]).toMatchObject({ result: '-10', exit: '90' });
  });
  it('lets an entry of this candle lose in it, but not win', () => {
    // Catches: a target paid by a high that came before the entry.
    const target = fresh();
    target.decide(open({ orderType: 'limit', price: '98' }), 1);
    target.meets('BTC-PERP', bar('100', '111', '97', '99'), 5);
    expect(target.trades).toEqual([]);
    expect(target.positions[0]).toMatchObject({ entryPrice: '98', size: '1' });
    const stop = fresh();
    stop.decide(open({ orderType: 'limit', price: '98' }), 1);
    stop.meets('BTC-PERP', bar('100', '111', '94', '99'), 5);
    expect(stop.trades[0]).toMatchObject({ result: '-3', ended: 'stop' });
  });
  it('fills an entry and its stop at the open when the candle opened beyond both', () => {
    // Catches: a sale at a price above everything the candle traded, which makes a win out of a trade that could only lose.
    const both = fresh();
    both.decide(open({ orderType: 'limit', price: '98', stopPrice: '95', targetPrice: null }), 1);
    both.meets('BTC-PERP', bar('90', '92', '88', '91'), 5);
    expect(both.positions).toEqual([]);
    expect(both.fills.map((one) => one.price)).toEqual(['90', '90']);
    expect(both.cash).toBe(START);
  });
  it('liquidates a limit entry in its own candle, also one without a stop', () => {
    // Catches: a trade that ends in profit though the same candle had taken everything.
    const it_ = fresh();
    it_.decide(open({ orderType: 'limit', price: '99', size: '4000', leverage: 40, stopPrice: null, targetPrice: null }), 1);
    it_.meets('BTC-PERP', bar('100', '101', '80', '100'), 5);
    expect(it_.positions).toEqual([]);
    expect(it_.said?.words).toMatch(/Liquidated/);
  });
  it('counts every fee once: on the way in, on the way out, and in the money', () => {
    // Catches: a result and a balance that don't agree.
    const it_ = fresh('100', { ...terms, costs: { maker: '2', taker: '5' } });
    it_.decide(open({ size: '10' }), 1);
    it_.decide({ kind: 'close', symbol: 'BTC-PERP', share: '0.5', orderType: 'market', price: null }, 2);
    it_.sees('BTC-PERP', '104');
    it_.decide({ kind: 'close_all' }, 3);
    // In 1,000 at 5 bps, out 500 and 520 at 5 bps, and five coins that made 4 each.
    expect(it_.trades).toHaveLength(1);
    expect(it_.trades[0]!.result).toBe('18.99');
    expect(it_.result).toBe('18.99');
    expect(it_.cash).toBe('10018.99');
  });
  it('turns a position over, and ends one that the account can no longer hold', () => {
    // Catches: a flip that leaves a stop behind, and a loss larger than everything there was.
    const it_ = fresh();
    it_.decide(open({ size: '900', stopPrice: null, targetPrice: null }), 1);
    const end = Number(it_.positions[0]!.liquidationPrice);
    expect(end).toBeGreaterThan(88);
    expect(end).toBeLessThan(91);
    it_.meets('BTC-PERP', bar('100', '100', '80', '85'), 5);
    expect(it_.trades[0]).toMatchObject({ ended: 'liquidation' });
    expect(Number(it_.cash)).toBeGreaterThan(0);
    const turned = fresh();
    turned.decide(open(), 1);
    turned.decide({ kind: 'flip', symbol: 'BTC-PERP' }, 2);
    expect(turned.positions[0]).toMatchObject({ side: 'short', size: '1' });
    expect(turned.orders).toEqual([]);
  });
});

const btc: Market = {
  id: 'BTC-PERP',
  base: 'BTC',
  quote: 'USDC',
  name: 'Bitcoin',
  kind: 'perp',
  group: 'crypto',
  open: true,
  closed: null,
  maxLeverage: 40,
  sizeStep: '0.00001',
  priceStep: () => '0.1',
  minValue: '10',
};
const known = <T>(value: T): Live<T> => {
  const said: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => said, watch: () => () => {} };
};
/** The account of now. Whoever asks it anything but the list of markets, the watchlist and what they arranged has gone too far. */
function real(asked: string[]): Plug {
  const may: Partial<Plug> = {
    markets: known([btc]),
    quotes: known({}),
    quote: () => known({ mark: '2000' } as never),
    preview: () => ({ fee: '5', size: '5', price: '2000' }) as never,
    watchlist: { ...known(['BTC-PERP']), set: () => void asked.push('watchlist.set') },
    kept: <T>(name: string, first: T) => ({ ...known(first), set: () => void asked.push('set ' + name) }),
  };
  return new Proxy(may as Plug, {
    get(at, name: keyof Plug) {
      if (name in at) return at[name];
      asked.push(String(name));
      return undefined;
    },
  });
}

describe('the desk of a past moment', () => {
  const draft = {
    do: 'open',
    market: 'BTC-PERP',
    side: 'long',
    kind: 'market',
    size: { in: 'quote', amount: '500' },
    stop: '1000',
    target: 'none',
  } as const;
  it('opens, holds and closes a practice trade without a question to the account of now', async () => {
    // Catches: a practice order that reaches the exchange, or a price of now that reaches the practice.
    const asked: string[] = [],
      desk = createPastDesk(real(asked), source(), 'BTC-PERP', '1h', T0 + 30 * H, () => NOW);
    await soon();
    const seen = await desk.plug.review(draft);
    expect(seen).not.toHaveProperty('refused');
    expect(await desk.plug.send(seen as Reviewed)).toMatchObject({ result: 'accepted' });
    expect(desk.account.positions[0]).toMatchObject({ side: 'long', entryPrice: String(priceAt(T0 + 30 * H)) });
    expect(desk.plug.orders.read()).toMatchObject({ value: [{ kind: 'stop', trigger: '1000' }] });
    desk.plug.kept?.('desk:drawings:BTC-PERP', []).set([]);
    desk.plug.watchlist.set([]);
    for (let i = 0; i < 50; i++) desk.on('1h');
    expect(Number(desk.account.result)).toBeGreaterThan(0);
    expect(asked).toEqual([]);
  });
  it('counts what an order costs them, also where nine tenths of the price is no price', async () => {
    // Catches: a practice without fees because the ticket was asked about a price between two steps.
    const now = real([]),
      whole: Plug = {
        ...now,
        markets: known([{ ...btc, priceStep: () => '1' }]),
        quotes: known({}),
        quote: () => known({ mark: '2005' } as never),
        watchlist: now.watchlist,
        preview: (d) => ({ fee: 'price' in d && d.price?.includes('.') ? null : '5', size: '5', price: '2000' }) as never,
      },
      desk = createPastDesk(whole, source(), 'BTC-PERP', '1h', T0 + 30 * H, () => NOW);
    await soon();
    await desk.plug.send((await desk.plug.review(draft)) as Reviewed);
    expect(desk.free).toBe(false);
    expect(Number(desk.account.cash)).toBeLessThan(Number(START));
  });
  it('says in the review what the account has once it is through', async () => {
    // Catches: a review of a close that says nothing comes free, and one that forgets the fee.
    const now = real([]),
      desk = createPastDesk(
        {
          ...now,
          markets: known([{ ...btc, priceStep: () => '1' }]),
          quotes: known({}),
          quote: () => known({ mark: '2005' } as never),
          preview: () => ({ fee: '5', size: '5', price: '2000' }) as never,
        },
        source(),
        'BTC-PERP',
        '1h',
        T0 + 30 * H,
        () => NOW,
      );
    await soon();
    const out = { do: 'close', market: 'BTC-PERP', kind: 'market' } as const,
      steps: readonly Draft[] = [
        draft,
        { ...draft, side: 'short', size: { in: 'quote', amount: '100' }, stop: 'none' },
        { ...out, share: '0.5' },
        { do: 'flip', market: 'BTC-PERP' },
        { ...out, share: '1' },
      ];
    for (const one of steps) {
      const seen = (await desk.plug.review(one)) as Reviewed,
        said = seen.preview.after;
      expect(await desk.plug.send(seen)).toMatchObject({ result: 'accepted' });
      for (const [what, is] of [
        [said.equity, desk.account.equity],
        [said.free, desk.account.free],
        [said.marginUsed, desk.account.used],
      ] as const)
        expect(Number(what), one.do).toBeCloseTo(Number(is), 4);
      desk.on('1h');
    }
    expect(desk.account.used).toBe('0');
  });
  it('counts nothing as earned or paid in the review of a limit that only waits', async () => {
    // Catches: a close far above the price that already shows its profit, and a fee for an order that may never fill.
    const now = real([]),
      whole: Plug = {
        ...now,
        markets: known([{ ...btc, priceStep: () => '1' }]),
        quotes: known({}),
        quote: () => known({ mark: '2005' } as never),
        preview: () => ({ fee: '5', size: '5', price: '2000' }) as never,
      },
      desk = createPastDesk(whole, source(), 'BTC-PERP', '1h', T0 + 30 * H, () => NOW);
    await soon();
    const entry = desk.plug.preview({ ...draft, kind: 'limit', price: '1020', stop: 'none' });
    expect([entry.after.equity, entry.before.equity]).toEqual([START, START]);
    await desk.plug.send((await desk.plug.review(draft)) as Reviewed);
    const exit = (price: string) => desk.plug.preview({ do: 'close', market: 'BTC-PERP', share: '1', kind: 'limit', price });
    expect(exit('2500').after).toEqual(exit('2500').before);
    // Through the price it fills at once, at the price of the market.
    const now900 = exit('900');
    expect([now900.price, now900.fee, now900.after.marginUsed]).toEqual([
      desk.plug.preview({ do: 'flip', market: 'BTC-PERP' }).price,
      desk.plug.preview({ do: 'close all' }).fee,
      '0',
    ]);
    expect(
      await desk.plug.send(
        (await desk.plug.review({ do: 'close', market: 'BTC-PERP', share: '1', kind: 'limit', price: '900' })) as Reviewed,
      ),
    ).toMatchObject({ result: 'accepted' });
    expect(Number(now900.after.equity)).toBeCloseTo(Number(desk.account.equity), 4);
  });
  it('sends no review of a moment that is over', async () => {
    // Catches: a practice order at a price that has moved on.
    const desk = createPastDesk(real([]), source(), 'BTC-PERP', '1h', T0 + 30 * H, () => NOW);
    await soon();
    const seen = (await desk.plug.review(draft)) as Reviewed;
    desk.on('1h');
    expect(await desk.plug.send(seen)).toMatchObject({ result: 'refused', code: 'replay.moved' });
    expect(desk.account.cash).toBe(START);
  });
});
