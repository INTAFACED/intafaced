import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Live, Order, Position } from '../../plug';
import { STRATEGY_RUN_ENDS } from '@intafaced/contracts/trade-strategy-runs-procedures';
import type { Known } from '../../plug';
import type { Answer } from '../../plug/person';
import type { Trades } from '../../base/reviews';
import { exchange, type Exchange } from '../orders/exchange.testkit';
import type { Answer as Reading } from '../store';
import type { Count, DayLoss, Pause } from './met';
import { createRules } from './rules';

const BTC = 'BTC-PERP';
const ETH = 'ETH-PERP';
const T0 = Date.parse('2026-12-13T09:00:00.000Z');
const MIDNIGHT = '2026-12-14T00:00:00.000Z';
const HOUR = 3_600_000;

beforeEach(() => {
  vi.useFakeTimers({ now: T0, shouldAdvanceTime: true, advanceTimeDelta: 200 });
  return () => vi.useRealTimers();
});
async function running<T>(job: Promise<T>): Promise<T> {
  let done = false;
  const mark = () => void (done = true);
  job.then(mark, mark);
  while (!done) await vi.advanceTimersByTimeAsync(100);
  return job;
}

const sim = { venue: { id: 'sim', name: 'Sim', test: true }, owner: '0xa1' };
const dayLoss = (over: Partial<DayLoss> = {}, today: Partial<NonNullable<DayLoss['today']>> = {}): DayLoss => ({
  ...sim,
  asset: 'USDC',
  active: null,
  pending: null,
  today: { loss: '0', since: '2026-12-13T00:00:00.000Z', asOf: null, resetsAt: MIDNIGHT, reached: false, ...today },
  ...over,
});
const LOST = { ok: false as const, reason: 'uncertain' as const, message: 'the connection was cut' };
const AWAY = { ok: false as const, reason: 'uncertain' as const, status: 503, code: 'trade.daily_loss_unavailable', message: 'TEST: away' };
const ok = <T>(data: T) => ({ ok: true as const, data });

/** The rules on a pretend exchange that really cancels, with a service that keeps them. */
function world() {
  const x = exchange();
  const tab = x.tab();
  const service = {
    loss: dayLoss(),
    pause: { ...sim, active: null, pending: null, cooling: null, held: null } as Pause,
    count: { ...sim, active: null, pending: null, countsFrom: null, counted: null } as Count,
    /** Its answer to a change is lost: before it arrived, or after. */
    lose: null as null | 'before' | 'after',
    /** The exchange is away, so the limit for a day can't be read or changed. */
    away: false,
    asked: [] as { name: string; input: Record<string, unknown> }[],
  };
  const change = <T>(name: string, input: Record<string, unknown>, apply: () => T) => {
    service.asked.push({ name, input });
    if (service.away) return AWAY;
    if (service.lose === 'before') return LOST;
    const answer = ok(apply());
    return service.lose === 'after' ? LOST : answer;
  };
  const call = async ({ name }: { name: string }, input: Record<string, never>) => {
    if (name === 'trade.coolDown.hold')
      return change(name, input, () => {
        service.pause = { ...service.pause, held: { until: input['until']! } };
        return { until: input['until'] };
      });
    if (name === 'trade.dailyLoss.set')
      return change(name, input, () => {
        const reached = Number(service.loss.today!.loss) >= Number(input['limit']);
        service.loss = dayLoss({ active: { mode: input['mode']!, limit: input['limit']! } }, { ...service.loss.today, reached });
        return service.loss;
      });
    if (name === 'trade.dailyLoss.setForTomorrow')
      return change(name, input, () => {
        const pending = { terms: { mode: input['mode']!, limit: input['limit']! }, effectiveAt: MIDNIGHT };
        service.loss = { ...service.loss, pending };
        return service.loss;
      });
    if (name === 'trade.dailyLoss.get') return service.away ? AWAY : ok(service.loss);
    if (name === 'trade.coolDown.get') return ok(service.pause);
    throw new Error(name);
  };
  const orders = (): Order[] =>
    x.resting().map((o): Order => ({
      id: o.venueClientOrderId ?? o.venueOrderId!,
      market: o.symbol,
      side: o.side,
      kind: 'limit',
      size: o.amount,
      filled: o.filled,
      price: o.price,
      trigger: o.trigger?.price ?? null,
      closesOnly: o.reduceOnly,
      at: T0,
      ...(o.waitsForEntry ? { waitsFor: 'its entry' } : {}),
    }));
  const positions = (): Position[] =>
    [BTC, ETH].flatMap((market) => {
      const size = x.held(market);
      if (size === '0') return [];
      const side = size.startsWith('-') ? 'short' : 'long';
      return [{ market, side, size: size.replace('-', ''), stop: null, guardsRead: 'known' } as Position];
    });
  const now = <T>(read: () => T | null): Live<T> => ({
    read: () => {
      const value = read();
      return value === null ? { is: 'unknown', why: '' } : { is: 'known', value, at: T0 };
    },
    watch: () => () => undefined,
  });
  const seen = {
    orders: true,
    watched: true as boolean | null,
    borrowed: false,
    foreign: [] as string[],
    ideas: { is: 'known', value: [], at: T0 } as Known<readonly Trades[]>,
  };
  const reading = <T>(read: () => T) => ({ read: (): Reading<T> => ({ value: read(), at: T0 }), watch: () => () => undefined });
  const rules = createRules({
    whose: () => 'me',
    loss: reading(() => service.loss),
    pause: reading(() => service.pause),
    count: reading(() => service.count),
    again: () => undefined,
    owner: () => '0xa1',
    api: () => ({ call }) as never,
    orders: now(() => (seen.orders ? orders() : null)),
    positions: now(positions),
    names: (id) => ({ base: id.replace('-PERP', ''), priceStep: () => '1' }),
    ideas: { read: () => seen.ideas as Known<readonly never[]>, watch: () => () => undefined },
    review: tab.review,
    send: tab.send,
    ours: (id) => !seen.foreign.includes(id),
    became: async (id) => x.orders.get(id) ?? null,
    watched: () => seen.watched,
    borrowed: () => seen.borrowed,
  });
  const press = async (draft: Draft) => {
    const made = await running(tab.review(draft));
    if ('refused' in made) throw new Error(made.words);
    return running(tab.send(made));
  };
  const bid = (price: string, market = BTC, side: 'long' | 'short' = 'long') =>
    press({ do: 'open', market, side, size: { in: 'base', amount: '0.1' }, kind: 'limit', price, stop: 'none', target: 'none' });
  return { x, service, seen, rules, press, bid };
}
const words = (one: Answer) => ('words' in one ? one.words : one.result);
const at = (x: Exchange) => x.resting().map((o) => o.trigger?.price ?? o.price);
const until = T0 + HOUR;

describe('done for now', () => {
  // Catches: a way out that goes with the entries, or an entry that stays and opens something after "no new trades".
  it('takes away what waits to open something and nothing else, and says so before the yes', async () => {
    const { x, rules, press, bid } = world();
    await press({
      do: 'open',
      market: BTC,
      side: 'long',
      size: { in: 'base', amount: '0.2' },
      kind: 'market',
      stop: '40000',
      target: 'none',
    });
    await bid('45000');
    // Inside the long: somebody's own way out, placed as a plain order.
    x.place({ symbol: BTC, side: 'sell', amount: '0.2', price: '60000' });
    // Larger than the long: it would turn it round.
    x.place({ symbol: BTC, side: 'sell', amount: '0.3', price: '61000' });
    const { takes, refused } = rules.before({ do: 'done', until });
    expect(refused).toBeNull();
    expect(takes[0]).toMatch(/^No new trades until \d\d:\d\d, 1 h from now\.$/);
    expect(takes.slice(1)).toEqual([
      'Cancels 2 waiting orders: buy 0.1 BTC at 45,000 and sell 0.3 BTC at 61,000.',
      'BTC long stays open, without a stop.',
      'Stop losses and take profits stay, and you can always close.',
      'It can’t be made shorter. It covers this desk only, not the exchange’s own page.',
    ]);
    const answer = await running(rules.do({ do: 'done', until }));
    expect([answer.result, words(answer)]).toEqual([
      'done',
      expect.stringMatching(/^No new trades until .* 2 waiting orders cancelled\.$/),
    ]);
    expect(at(x).sort()).toEqual(['40000', '60000']);
  });

  // Catches: somebody trying it on a borrowed account, and then finding their own one closed for new trades without a word.
  it('says on a borrowed account that it holds for their own as well', () => {
    const { rules, seen } = world(),
      own = 'It holds for your own account too.',
      asked = () => [rules.before({ do: 'done', until }), rules.before({ do: 'rule', dayLoss: { most: '500', hard: true } })];
    for (const { takes } of asked()) expect(takes).not.toContain(own);
    seen.borrowed = true;
    for (const { takes } of asked()) expect(takes.at(-1)).toBe(own);
  });

  // Catches: "3 cancelled" while one of them filled first or still waits.
  it('says of each order what the exchange says of it', async () => {
    const { x, seen, rules, bid } = world();
    for (const price of ['45000', '44000', '43000']) await bid(price);
    const [first, , last] = x.resting(BTC).map((o) => o.venueClientOrderId!);
    seen.foreign = [last!];
    x.state.onTheWay = () => {
      x.state.onTheWay = null;
      x.fill(first!, '0.1');
    };
    const answer = await running(rules.do({ do: 'done', until }));
    expect(answer.result).toBe('unanswered');
    expect(words(answer)).toContain('1 waiting order cancelled.');
    expect(words(answer)).toContain('Buy 0.1 BTC at 45,000 filled before it could be cancelled.');
    expect(words(answer)).toContain('Still waits: buy 0.1 BTC at 43,000. It wasn’t placed here, so cancel it where you placed it.');
  });

  // Catches: orders that go although nobody knows whether new ones are held, and "it didn't work" about a hold that stands.
  it('looks after a lost answer whether it counts, and cancels nothing before it knows', async () => {
    const { x, service, rules, bid } = world();
    await bid('45000');
    service.lose = 'before';
    expect((await running(rules.do({ do: 'done', until }))).result).toBe('unanswered');
    expect(at(x)).toEqual(['45000']);
    service.lose = 'after';
    expect((await running(rules.do({ do: 'done', until }))).result).toBe('done');
    expect(at(x)).toEqual([]);
  });

  // Catches: "cancelled as soon as they can be" for somebody whose orders nobody may cancel, who then leaves.
  it('promises to cancel orders it can’t read only where somebody may do it', () => {
    const { seen, rules } = world();
    seen.orders = false;
    expect(rules.before({ do: 'done', until }).takes[1]).toMatch(
      /Those placed here that open something are cancelled as soon as they can be\.$/,
    );
    seen.watched = false;
    expect(rules.before({ do: 'done', until }).takes[1]).toMatch(/Cancel those that open something yourself/);
  });

  it('can be made longer and never shorter', () => {
    const { service, rules } = world();
    service.pause = { ...service.pause, held: { until: new Date(until).toISOString() } };
    expect(rules.before({ do: 'done', until: until - 60_000 }).refused).toMatch(/can’t be made shorter/);
    expect(rules.before({ do: 'done', until: until + HOUR }).refused).toBeNull();
    expect(rules.before({ do: 'done', until: T0 + 25 * HOUR }).refused).toBe('At most 24 hours.');
  });
});

describe('the most to lose in a day', () => {
  const limit = (most: string) => ({ do: 'rule', dayLoss: { most, hard: true } }) as const;

  // Catches: a limit that only warns although the review said that new trades wait.
  it('is set to hold new trades, and says what is left', async () => {
    const { x, service, rules, bid } = world();
    await bid('45000');
    service.loss = dayLoss({}, { loss: '24.71' });
    const { takes } = rules.before(limit('500'));
    expect(takes[0]).toMatch(/^When today’s loss reaches 500 USDC, new trades wait until .*\. The same every day\.$/);
    expect(takes[1]).toBe('Lost today: 24.71 USDC. Left: 475.29 USDC.');
    const answer = await running(rules.do(limit('500')));
    expect([answer.result, words(answer)]).toEqual(['done', 'Day limit 500 USDC. 475.29 USDC left today.']);
    expect(service.asked).toEqual([{ name: 'trade.dailyLoss.set', input: { owner: '0xa1', limit: '500', mode: 'blocking' } }]);
    expect(at(x)).toEqual(['45000']);
  });

  it('that today has reached already takes the waiting orders away at once', async () => {
    const { x, service, rules, bid } = world();
    await bid('45000');
    service.loss = dayLoss({}, { loss: '600' });
    expect(rules.before(limit('500')).takes.slice(0, 2)).toEqual([
      expect.stringMatching(/^You lost 600 USDC today, so new trades stop now, until/),
      'Cancels 1 waiting order.',
    ]);
    expect(words(await running(rules.do(limit('500'))))).toMatch(/^New trades wait until .* 1 waiting order cancelled\.$/);
    expect(at(x)).toEqual([]);
  });

  // Catches: a limit for tomorrow that stops today's new trades or takes a waiting order away, because today lost more than that already.
  it('from tomorrow leaves today as it is, also when today has lost more', async () => {
    const { x, service, rules, bid } = world();
    await bid('45000');
    service.loss = dayLoss({}, { loss: '600' });
    const order = { do: 'rule', dayLoss: { most: '500', hard: true, from: 'tomorrow' } } as const;
    const { refused, takes } = rules.before(order);
    expect(refused).toBeNull();
    expect(takes.slice(0, 2)).toEqual([
      expect.stringMatching(/^Counts from .*: when a day’s loss reaches 500 USDC, new trades wait until that day is over\.$/),
      'Nothing changes today. You can still trade, and no order is cancelled.',
    ]);
    // Also when the answer is lost on its way: what the service keeps now is the answer.
    service.lose = 'after';
    const answer = await running(rules.do(order));
    expect([answer.result, words(answer)]).toEqual([
      'done',
      expect.stringMatching(/^It counts from (?:tomorrow )?\d\d:\d\d\. Today stays as it is\.$/),
    ]);
    expect(service.asked).toEqual([{ name: 'trade.dailyLoss.setForTomorrow', input: { owner: '0xa1', limit: '500', mode: 'blocking' } }]);
    expect(at(x)).toEqual(['45000']);
    const now = (rules.rules.read() as { value: { met: object | null; dayLoss: { now: object | null; coming: object | null } } }).value;
    expect(now).toMatchObject({ met: null, dayLoss: { now: null, coming: { to: { most: '500', hard: true }, at: Date.parse(MIDNIGHT) } } });
  });

  // Catches: "$0 lost" about an account that nobody could read, and "the limit is off" while its loss got smaller again.
  it('never calls an unread day a quiet one, and stays reached until the day is over', () => {
    const { service, rules } = world();
    const read = () => (rules.rules.read() as { value: { today: { lost: string | null }; met: object | null } }).value;
    service.loss = dayLoss({ active: { mode: 'blocking', limit: '500' } }, { loss: null });
    expect(read().today.lost).toBeNull();
    expect(read().met).toMatchObject({ rule: 'dayLoss', holds: true, words: expect.stringMatching(/^Today’s loss can’t be read/) });
    expect(rules.before(limit('400')).takes).toContain('Today’s loss can’t be read right now. New trades wait until it can.');
    service.loss = dayLoss({ active: { mode: 'blocking', limit: '500' } }, { loss: '320', reached: true });
    expect(read().met).toMatchObject({ rule: 'dayLoss', holds: true, until: Date.parse(MIDNIGHT) });
    service.loss = dayLoss({ active: { mode: 'advisory', limit: '500' } }, { loss: '520', reached: true });
    expect(read().met).toMatchObject({ rule: 'dayLoss', holds: false });
  });

  it('counts at once when it is smaller and a day later when it is larger or off', () => {
    const { service, seen, rules } = world();
    service.loss = dayLoss({ active: { mode: 'blocking', limit: '500' } });
    expect(rules.before(limit('400')).takes[0]).toMatch(/^When today’s loss reaches 400 USDC/);
    expect(rules.before(limit('900')).takes).toEqual([
      '900 USDC is looser than now, so it counts from tomorrow 09:00.'.replace('09:00', new Date(T0).toTimeString().slice(0, 5)),
      'Until then your limit of 500 USDC holds.',
    ]);
    expect(rules.before({ do: 'rule', dayLoss: null }).takes[1]).toBe('Until then your limit of 500 USDC holds.');
    // Nobody may cancel for them while they are away, so nobody promises it.
    seen.watched = false;
    expect(rules.before(limit('400')).takes[2]).toMatch(/^Orders that wait to open something stay until you cancel them/);
  });

  // Catches: "they are cancelled then" while nobody could read whether INTAFACED may cancel for them (#17515).
  it('says that it can’t tell while the permission can’t be read, and promises nothing', () => {
    const { seen, rules } = world();
    seen.watched = null;
    const { takes } = rules.before(limit('400'));
    expect(takes[2]).toMatch(/may stay: whether INTAFACED may cancel them for you can’t be read right now\.$/);
    seen.orders = false;
    const done = rules.before({ do: 'done', until }).takes;
    expect(done[1]).toMatch(/Cancel those that open something yourself: whether INTAFACED may do it for you can’t be read either\.$/);
    expect([...takes, ...done].join(' ')).not.toMatch(/cancelled then|as soon as they can be/);
  });
});

// Catches: "Stops and targets stay, and you can always close" over a limit that sold an idea's 0.5 ZEC and ended it for good (31 Dec 2026).
describe('what trades automatically', () => {
  const idea = (some: Partial<Trades> = {}): Trades => ({
    state: 'running',
    began: T0 - HOUR,
    holds: [{ side: 'long', size: '0.5', coin: 'ZEC', stop: null }],
    inAll: '-0.3351',
    ...some,
  });
  const trading = (...value: Trades[]): Known<readonly Trades[]> => ({ is: 'known', value, at: T0 });
  const day = (most: string, hard = true, from?: 'tomorrow') =>
    ({ do: 'rule', dayLoss: { most, hard, ...(from ? { from } : {}) } }) as const;
  const blocking = (most: string, today: Partial<NonNullable<DayLoss['today']>> = {}) =>
    dayLoss({ active: { mode: 'blocking', limit: most } }, today);

  // The service ends them with a limit for a day whether it is a first one, smaller, larger, off, from tomorrow or one that only warns.
  const EVERY: readonly (readonly [string, DayLoss, Parameters<ReturnType<typeof world>['rules']['before']>[0]])[] = [
    ['a first one', dayLoss({}, { loss: '1' }), day('500')],
    ['one that today has passed', dayLoss({}, { loss: '600' }), day('500')],
    ['one while today can’t be read', dayLoss({}, { loss: null }), day('500')],
    ['one that only warns', dayLoss({}, { loss: '1' }), day('500', false)],
    ['one that only warns and is passed', dayLoss({}, { loss: '600' }), day('500', false)],
    ['one from tomorrow', dayLoss({}, { loss: '600' }), day('500', true, 'tomorrow')],
    ['a smaller one', blocking('500', { loss: '1' }), day('400')],
    ['a larger one', blocking('500', { loss: '1' }), day('900')],
    ['a hard one that shall only warn', blocking('500', { loss: '1' }), day('500', false)],
    ['none any more', blocking('500', { loss: '1' }), { do: 'rule', dayLoss: null }],
  ];
  it.each(EVERY)('is said to end before a yes to %s', (_, loss, order) => {
    const { service, seen, rules } = world();
    service.loss = loss;
    const says = () => rules.before(order).takes.join(' ');
    const before = says();
    expect(before).not.toMatch(/idea/);
    seen.ideas = trading(idea());
    expect(says()).toMatch(
      /[Yy]our idea closes what it holds( now)? and stops for good\. Right now it holds 0\.5 ZEC\. It has lost 0\.34 USDC so far\./,
    );
    expect(says()).not.toMatch(/(^|\. )Stop losses and take profits stay/);
    seen.ideas = { is: 'unknown', why: '' };
    expect(says()).toMatch(/What your ideas trade can’t be read right now\. .*stops for good\./);
    seen.ideas = { is: 'loading' };
    expect(says()).toMatch(/hasn’t been read yet\. .*stops for good\./);
    // One that waits for their wallet or is over loses nothing by it.
    seen.ideas = trading(idea({ state: 'waiting' }), idea({ state: 'over' }));
    expect(says()).toBe(before);
  });
  it('is every reason of the service that is a rule of their own', () => {
    // A new one here ends ideas as well: the review of that rule has to say so, and then it belongs into this list and into EVERY.
    expect(STRATEGY_RUN_ENDS.filter((why) => why.startsWith('person_'))).toEqual(['person_daily_loss']);
  });

  it('is counted, with what is unread named and copied traders beside ideas', () => {
    const { service, seen, rules } = world();
    service.loss = dayLoss({}, { loss: '600' });
    const says = (...all: Trades[]) => {
      seen.ideas = trading(...all);
      return rules.before(day('500')).takes;
    };
    const btc = idea({ holds: [{ side: 'short', size: '0.00978', coin: 'BTC', stop: null }], inAll: '2' });
    expect(says(idea(), btc).slice(1, 3)).toEqual([
      'Your 2 ideas close what they hold now and stop for good.',
      'Right now they hold 0.5 ZEC and 0.00978 BTC sold short. Together they have made 1.66 USDC so far.',
    ]);
    expect(says(idea(), idea({ holds: null, inAll: null }))[2]).toBe(
      'Right now they hold 0.5 ZEC. What one of them holds can’t be read, so there may be more. What they made can’t be read right now.',
    );
    expect(says(idea({ holds: [], inAll: '0' }))[2]).toBe('Right now it holds nothing. It has made nothing so far.');
    expect(says(idea({ holds: null }))[2]).toBe('What it holds can’t be read right now. It has lost 0.34 USDC so far.');
    expect(says(idea(), idea({ what: 'copy' }))[1]).toBe('Your idea and your copied trader close what they hold now and stop for good.');
    expect(says(idea({ what: 'copy' }))[1]).toBe('Your copied trader closes what it holds now and stops for good.');
  });

  // The service ends only what traded already when the limit was reached.
  it('goes on tomorrow when it began after the limit was reached', () => {
    const { service, seen, rules } = world();
    service.loss = blocking('500', { loss: '600', reached: true, reachedAt: new Date(T0 - 1_000).toISOString() });
    seen.ideas = trading(idea({ began: T0 - 500, holds: [] }));
    const says = rules.before(day('400')).takes.join(' ');
    expect(says).toMatch(/Your idea opens nothing before .* either, and continues automatically after that\./);
    expect(says).not.toMatch(/for good/);
  });
  it('is said once more when the limit is set, and only waits while they are done', async () => {
    const { service, seen, rules } = world();
    seen.ideas = trading(idea());
    expect(rules.before({ do: 'done', until }).takes.join(' ')).toMatch(
      /Your idea opens nothing before .* either, and continues automatically after that\./,
    );
    service.loss = dayLoss({}, { loss: '600' });
    expect(words(await running(rules.do(day('500'))))).toMatch(
      /^New trades wait until .*\. Your idea closes what it holds now and stops for good\.$/,
    );
  });

  // Catches: "it may count already" about a limit that our service says it didn't change, because the exchange was away.
  it('says that nothing is changed while the exchange is away', async () => {
    const { service, rules } = world();
    service.away = true;
    expect(await running(rules.do(day('500')))).toMatchObject({
      result: 'refused',
      code: 'trade.daily_loss_unavailable',
      words: 'Your limits can’t be read right now, so nothing is changed. Try again in a moment.',
    });
  });
});
