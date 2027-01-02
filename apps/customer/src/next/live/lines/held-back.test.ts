import { describe, expect, it } from 'vitest';
import type { VenueFill } from '../../../features/trade/plain';
import { cover } from '../../base/veil.ts';
import type { Draft, Known, Market, Preview, Problem, Quote, Refused } from '../../plug.ts';
import { cell } from '../cell.ts';
import { ago, fill } from '../money/month.testkit.ts';
import { chooseLine, createHeldBack, isUrgentNotice, type HeldBack } from './index.ts';
import type { Views } from './held-back.ts';

const HOUR = 3_600_000;
const START = ago(0);
const partial = <T>(some: Partial<T>): T => some as T;
const MARKETS = [
  partial<Market>({ id: 'BTC-PERP', base: 'BTC', priceStep: () => '1' }),
  partial<Market>({ id: 'SOL-PERP', base: 'SOL', priceStep: () => '0.01' }),
];
const LIMIT = 'trade.daily_loss_limit_reached';
const DONE = 'trade.trading_done';
const stops = (code: string): Problem => ({ field: 'account', words: 'TEST', weight: 'stops', code });
/** A day's loss that reached its limit, and no pause or number of trades. */
const LOSS = partial<Views['loss']>({
  active: partial<NonNullable<Views['loss']['active']>>({ limit: '100', mode: 'blocking' }),
  today: partial<NonNullable<Views['loss']['today']>>({ loss: '120', reached: true, resetsAt: '2030-01-01T00:00:00Z' }),
});
const PAUSE = partial<Views['pause']>({ active: null, held: null });
const REACHED: Views = { loss: LOSS, pause: PAUSE, count: partial<Views['count']>({ active: null, counted: null }) };
type Opens = Extract<Draft, { do: 'open' }>;
const long = (more: Partial<Opens> = {}): Draft => ({
  do: 'open',
  market: 'BTC-PERP',
  side: 'long',
  kind: 'market',
  size: { in: 'quote', amount: '2000' },
  stop: '57000',
  target: 'none',
  ...more,
});

/** One person's app: what stands in an order's way, the price, their fills and their account can all change. */
function app() {
  const is = {
    now: START,
    who: 'mine' as string | null,
    problems: [stops(LIMIT)] as Problem[],
    size: '0.03333' as string | null,
    rate: undefined as string | undefined,
    rules: REACHED as Views | null,
    fills: [] as VenueFill[],
    late: false,
  };
  const kept = cell<HeldBack | null>({ is: 'known', value: null, at: 0 });
  const price = cell<Quote>({ is: 'loading' });
  const listed = cell<number>({ is: 'known', value: 0, at: 0 });
  const reads = (): void => listed.set({ is: 'known', value: is.fills.length, at: ++turn });
  let turn = 0;
  const part = createHeldBack({
    kept: { ...kept, set: (next) => kept.set({ is: 'known', value: next, at: 0 }) },
    preview: () => partial<Preview>({ problems: is.problems, size: is.size, ...(is.rate ? { rate: is.rate } : {}) }),
    rules: () => is.rules,
    fills: (get) => (get(listed), { value: is.fills, at: START, ...(is.late ? { late: true as const } : {}) }),
    quote: () => price,
    markets: cell<readonly Market[]>({ is: 'known', value: MARKETS, at: 0 }),
    whose: () => is.who,
    now: () => is.now,
  });
  return {
    is,
    part,
    kept: () => (kept.read() as Extract<Known<HeldBack | null>, { value: unknown }>).value,
    at(mark: string | null, how: 'known' | 'old' = 'known') {
      price.set(mark === null ? { is: 'loading' } : { is: how, value: partial<Quote>({ mark }), at: 0 });
      return this;
    },
    /** Another fill of theirs, as the exchange lists it. */
    filled(side: 'buy' | 'sell', at: number, symbol = 'BTC-PERP') {
      is.fills = [...is.fills, { ...fill(symbol, side, '0.01', '60000', 0, null, '0'), filledAt: new Date(at).toISOString() }];
      reads();
    },
    again: reads,
    line() {
      const now = part.line.read();
      if (now.is !== 'known') throw new Error('it is always known');
      return now.value;
    },
    says() {
      return this.line()?.words ?? null;
    },
  };
}
const tried = (draft = long(), mark = '60000') => {
  const one = app().at(mark);
  one.part.tried(draft);
  return one;
};

describe('what a limit of their own held back', () => {
  // Catches: an amount of another size or from another price, one rounded up, and a sentence that says more than two prices do.
  it('says which order it was and the price now, and how much less exactly its size costs at it, to the cent', () => {
    const one = tried();
    expect(one.says()).toBeNull();
    // 0.03333 BTC are $1,999.80 at $60,000. $935 less for each is $31.16355.
    one.at('59065');
    expect(one.says()).toBe(
      'Your daily limit held back your BTC long of $1,999.80 at $60,000. The price is now $59,065: the same size costs $31.16 less.',
    );
    const line = one.line()!;
    expect(line).toMatchObject({ moment: 'held', button: 'OK', press: { open: 'dismiss' }, stake: '31.16', until: START + 12 * HOUR });
    expect(line.words).not.toMatch(/saved|would|lost/i);
    expect(chooseLine([line], START)).toBe(line);
    expect(isUrgentNotice(line)).toBe(false);
    expect(cover(line.words)).not.toMatch(/1,999|31\.16/);
  });

  it('counts a short the other way, and says so where they had said “done”', () => {
    const one = app().at('60000');
    one.is.problems = [stops(DONE)];
    one.part.tried(long({ side: 'short' }));
    expect(one.at('59000').says()).toBeNull();
    expect(one.at('60100').says()).toBe(
      'You were done for now, so your BTC short of $1,999.80 at $60,000 didn’t go out. The price is now $60,100: the same size sells for $3.33 more.',
    );
  });

  // Catches: the app telling somebody that their own limit cost them something, and a figure from a price nobody has.
  it('is silent while the price went their way, stands still, moved by less than a cent, or isn’t fresh', () => {
    const one = tried();
    for (const mark of ['60000', '60500', '59999.8', '0', null]) expect(one.at(mark).says()).toBeNull();
    expect(one.at('59000', 'old').says()).toBeNull();
    expect(one.at('59000').says()).not.toBeNull();
    one.is.now = START + 12 * HOUR;
    one.again();
    expect(one.says()).toBeNull();
  });

  // Catches: an order that couldn't have gone out anyway, told as held back by the limit.
  it('keeps nothing unless the order was complete and that limit alone stood in its way', () => {
    const not = (change: (is: ReturnType<typeof app>['is']) => void, draft = long(), mark: string | null = '60000') => {
      const one = app().at(mark);
      change(one.is);
      one.part.tried(draft);
      expect(one.kept()).toBeNull();
    };
    const same = () => undefined;
    not((is) => (is.problems = []));
    not((is) => (is.problems = [stops(LIMIT), { field: 'size', words: 'TEST', weight: 'stops', code: 'next.too_big' }]));
    not((is) => (is.problems = [stops('trade.cool_down_active')]));
    not((is) => (is.problems = [{ ...stops(LIMIT), weight: 'warns' }]));
    not((is) => (is.size = null));
    not((is) => (is.size = '0'));
    // Dollars of another coin are no exact dollars.
    not((is) => (is.rate = '0.9998'));
    not((is) => (is.rules = null));
    // A pause after a loss runs as well, so it wasn't the limit alone.
    not((is) => {
      type Active = NonNullable<Views['pause']['active']>;
      const cooling = partial<NonNullable<Views['pause']['cooling']>>({ endsAt: new Date(START + HOUR).toISOString() });
      is.rules = { ...REACHED, pause: { ...PAUSE, active: partial<Active>({ minutes: 60, mode: 'blocking' }), cooling } };
    });
    // The loss can't be read, so the limit holds without anybody knowing that it was reached.
    not((is) => (is.rules = { ...REACHED, loss: { ...LOSS, today: null } }));
    not(same, long(), null);
    not(same, long({ closesOnly: true }));
    not(same, long({ when: '61000' }));
    not(same, long({ wait: 'w1' } as Partial<Opens>));
    not(same, long({ market: 'HYPE-USDC' }));
    not(same, { do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' });
  });

  // Catches: five presses told as five orders, or counted from the best of their prices.
  it('counts the same order once, from the first try, and tells only the newest other one', () => {
    const one = tried();
    for (const mark of ['60400', '60800', '59900']) {
      one.is.now += 60_000;
      // The stop that the ticket proposes moves along with the price.
      one.at(mark).part.tried(long({ stop: String(Number(mark) * 0.95) }));
    }
    expect(one.kept()).toMatchObject({ price: '60000', at: START });
    expect(one.at('59065').says()).toContain('costs $31.16 less');
    one.is.size = '0.05';
    one.part.tried(long({ size: { in: 'quote', amount: '3000' } }));
    expect(one.at('58965').says()).toBe(
      'Your daily limit held back your BTC long of $2,953.25 at $59,065. The price is now $58,965: the same size costs $5.00 less.',
    );
  });

  // Catches: a limit away from the price counted as if it had filled at once.
  it('counts a limit that the price hadn’t reached from the limit itself', () => {
    const one = tried(long({ kind: 'limit', price: '59000' }));
    expect(one.at('59500').says()).toBeNull();
    expect(one.at('58900').says()).toBe(
      'Your daily limit held back your BTC long of $1,966.47 at $59,000. The price is now $58,900: the same size costs $3.33 less.',
    );
    // One that the price had passed already goes at the price.
    expect(tried(long({ kind: 'limit', price: '61000' })).kept()).toMatchObject({ price: '60000' });
    expect(tried(long({ kind: 'limit', price: '61000', lasts: 'now or never' })).kept()).toBeNull();
  });

  // Catches: "held back" said of a trade that they have by now.
  it('is silent once they went in the same way after all, and while their fills can’t be read', () => {
    const one = tried().at('59000');
    one.filled('buy', START - HOUR);
    one.filled('sell', START + 1);
    one.filled('buy', START + 1, 'SOL-PERP');
    expect(one.says()).not.toBeNull();
    one.is.late = true;
    one.again();
    expect(one.says()).toBeNull();
    one.is.late = false;
    one.filled('buy', START + 1);
    expect(one.says()).toBeNull();
  });

  // Catches: a refusal that came after somebody else's account opened, kept as theirs.
  it('takes our service’s word where the app didn’t know of the rule yet, and never for another account', async () => {
    const no = (refused: string): Promise<Refused> => Promise.resolve({ refused, words: 'TEST' });
    const one = app().at('60000');
    one.is.problems = [];
    await Promise.all([one.part.tried(long(), no('next.no_price')), no('')]);
    expect(one.kept()).toBeNull();
    const switched = no(LIMIT);
    one.part.tried(long(), switched);
    one.is.who = 'another';
    await switched;
    await Promise.resolve();
    expect(one.kept()).toBeNull();
    const said = no(LIMIT);
    one.part.tried(long(), said);
    await said;
    await Promise.resolve();
    expect(one.kept()).toMatchObject({ rule: 'dayLoss', size: '0.03333', price: '60000' });
    const last = app().at('60000');
    last.is.problems = [];
    last.part.refused(long(), DONE);
    expect(last.kept()).toMatchObject({ rule: 'done' });
  });
});
