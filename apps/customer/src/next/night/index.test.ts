// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { PublicCandle, PublicFill } from '@intafaced/account-reader';
import { endedBy } from './ended';
import { openNight, type Came, type Night, type NoReading, type Reading, type Source } from './index';
import type { Ended } from './ring';
import { HOUR, parse } from './sums';
import { Exchange, NOW } from './storm.testkit';

const MINUTE = 60_000;
let account: Exchange;
let night: Night;
let ended: Ended[];
/** Nothing new comes in any more: the last reading stays, and only the clock goes on. */
let last: Reading | null;
/** Why nothing can be read. */
let lost: NoReading | null;
let between: Source['between'];
let hours: readonly PublicCandle[] | null;
let news: (came?: Came) => void;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  account = new Exchange('person');
  account.held = [
    {
      id: 'BTC',
      size: 1,
      mark: 50_000,
      entry: 50_000,
      leverage: 10,
      shared: true,
      own: 0,
      funding: 0,
      book: [[49_999, 100]],
    },
  ];
  account.cash = { '': 10_000 };
  ended = [];
  last = null;
  lost = null;
  hours = [];
  between = async () => ({ low: parse('49000'), high: parse('51000') });
  night = openNight({
    read() {
      if (lost !== null) return lost;
      const now = account.reading(Date.now());
      return last === null ? now : { ...last, look: now.look };
    },
    ended: () => ended,
    hours: () => hours,
    between: (...asked) => between(...asked),
    onNews(ear) {
      news = ear;
      return () => {};
    },
  });
});
afterEach(() => {
  night.close();
  vi.useRealTimers();
});

const after = (ms = 1_000) => vi.advanceTimersByTimeAsync(ms);
const words = () => night.read().watch.open.map((ring) => ring.words);
function goToBed(): void {
  night.ears(true);
  expect(night.ring()).toBeNull();
  expect(night.read().answer?.is).toBe('ring');
}
const price = (): number => Number(night.read().answer?.rows[0]?.ring?.price);
const stopped = (): void => {
  account.stops = [{ id: 'BTC', at: 49_000, size: 1, whole: true, worst: 44_100, type: 'market', time: 1, target: null }];
};

test('it rings at the price it named, once, and never promises a ring nobody can hear', async () => {
  expect(night.read().answer?.is).toBe('not yet');
  expect(night.ring()).toMatch(/sound/);
  expect(night.read().watch.on).toBe(false);
  goToBed();
  const named = price();
  account.held[0]!.mark = named + 5;
  await after();
  expect(night.read().watch.ringing).toBe(false);
  account.held[0]!.mark = named;
  await after();
  expect(night.read().watch).toMatchObject({ ringing: true, rang: 1, open: [{ market: 'BTC' }] });
  night.gotIt();
  await after(5_000);
  expect(night.read().watch).toMatchObject({ ringing: false, rang: 1 });
});

test('a yes never outlives what it was read from, and going blind rings', async () => {
  stopped();
  await after();
  expect(night.read().answer?.is).toBe('go');
  night.ears(true);
  expect(night.ring()).toBeNull();
  last = account.reading(Date.now());
  await after(50_000);
  expect(night.read().answer?.is).toBe('go');
  await after(15_000);
  expect(night.read().answer?.is).toBe('cant tell');
  expect(words()).toEqual([expect.stringMatching(/^I lost sight at /)]);
  expect(night.read().watch.ringing).toBe(true);
  lost = 'unreadable';
  await after();
  expect(night.read().answer?.is).toBe('cant tell');
});

test('a lost line takes the yes back at once, and rings only when it isn’t back after 45 seconds', async () => {
  stopped();
  night.ears(true);
  expect(night.ring()).toBeNull();
  await after();
  lost = 'no connection';
  news();
  await after(100);
  expect(night.read().answer).toMatchObject({ is: 'cant tell', rings: null, rows: [{ market: 'BTC' }] });
  await after(43_000);
  expect(words()).toEqual([]);
  lost = null;
  await after();
  expect(night.read().answer?.is).toBe('go');
  lost = 'no connection';
  await after(46_000);
  expect(words()).toEqual([expect.stringMatching(/^I lost sight at /)]);
  lost = null;
  await after();
  expect(words()).toEqual([expect.stringMatching(/^I couldn’t see your account from /)]);
});

test('a price that was agreed rings when it comes, also when it is gone by the next look and while nothing else can be read', async () => {
  goToBed();
  const come = (mark: number) => news({ market: 'BTC', mark: parse(String(mark)) });
  const named = price();
  come(named + 1);
  expect(words()).toEqual([]);
  come(named - 1);
  come(50_000);
  expect(words()).toEqual([expect.stringMatching(/^BTC reached /)]);
  expect(night.read().watch).toMatchObject({ ringing: true, rang: 1 });
  await after(5_000);
  expect(night.read().watch.rang).toBe(1);
  goToBed();
  lost = 'reading again';
  await after();
  come(named - 1);
  expect(night.read().watch.rang).toBe(2);
});

test('after a lost line it asks what the price did meanwhile, however short that was', async () => {
  goToBed();
  await after();
  between = async () => ({ low: parse(String(price() - 10)), high: parse('50100') });
  lost = 'no connection';
  await after(3_000);
  lost = null;
  await after();
  expect(words()).toEqual([expect.stringMatching(/^BTC reached .+ while I couldn’t see/)]);
});

test('when the past prices don’t come it asks again, and in the end it rings rather than keep silent', async () => {
  goToBed();
  await after();
  let asked = 0;
  between = async () => {
    asked += 1;
    throw new Error('no answer');
  };
  lost = 'no connection';
  await after(3_000);
  lost = null;
  await after(19_000);
  expect([asked, words()]).toEqual([2, []]);
  await after(3_000);
  expect([asked, words()]).toEqual([3, [expect.stringMatching(/^I can’t find out what the BTC price did between /)]]);
  expect(night.read().answer?.is).toBe('ring');
  // Where nobody traded there was no price to miss.
  night.gotIt();
  between = async () => null;
  lost = 'no connection';
  await after(3_000);
  lost = null;
  await after();
  expect(words()).toEqual([]);
  expect(night.read().watch.log.at(-1)?.words).toMatch(/^Nobody traded BTC /);
});

/** The last hour before "back at 07:00": it lies in the night in every time zone this may run in. */
const justBeforeBack = (atMs: number) => new Date(atMs).getHours() === 6;

test('a ring that no longer stands in for a stop says so once, and never looks good again while the past nights are worked out anew', async () => {
  goToBed();
  // The past nights arrive: on each of them the price fell through the ring and the forced close within the hour.
  const flat = parse('50000');
  const first = Math.floor(NOW / HOUR) * HOUR - 48 * HOUR;
  hours = Array.from({ length: 48 }, (_, i) => ({
    openMs: first + i * HOUR,
    open: flat,
    high: flat,
    low: justBeforeBack(first + i * HOUR) ? parse('37500') : flat,
    close: flat,
  }));
  await after(3_000);
  expect(night.read().answer?.is).toBe('not yet');
  expect(words()).toEqual([expect.stringMatching(/^BTC has no stop\. On \d+ of \d+ nights my ring might have come /)]);
  expect(night.read().watch.ringing).toBe(true);
  const seen = new Set<string | undefined>();
  night.onChange(() => seen.add(night.read().answer?.is));
  account.held[0]!.mark = 50_500;
  for (let i = 0; i < 50; i += 1) {
    news();
    await after(100);
  }
  expect(seen).toEqual(new Set(['not yet']));
  expect(night.read().watch.rang).toBe(1);
});

test('a forced close rings with what it cost', async () => {
  goToBed();
  await after();
  account.held = [];
  ended = [{ id: 'fill', market: 'BTC', at: Date.now(), result: parse('-4000'), by: 'force' }];
  await after();
  expect(words()).toEqual([expect.stringMatching(/^The exchange closed your BTC by force: [-−]4,000/)]);
});

test('a large position closed by force in several trades rings once, and no order twice', () => {
  const trade = (id: string, before: string, size: string, forced: boolean, orderId = 'x'): PublicFill => ({
    id,
    orderId,
    coin: 'BTC',
    side: 'sell',
    price: parse('50000'),
    size: parse(size),
    before: parse(before),
    result: parse('-10'),
    fee: 0n,
    forced,
    atMs: NOW + Number(id),
  });
  const parts = [trade('1', '10', '1', true), trade('2', '9', '1', true), trade('3', '8', '1', true, 'y')];
  expect(endedBy(parts, new Map()).map(({ id, by, result }) => [id, by, result])).toEqual([
    ['1', 'force', parse('-20')],
    ['3', 'force', parse('-10')],
  ]);
  expect(endedBy([trade('1', '2', '1', false), trade('2', '1', '1', false)], new Map([['x', 'stop']])).map(({ by }) => by)).toEqual([
    'stop',
  ]);
});

test('a trade that arrives before the position is gone still says why', async () => {
  goToBed();
  await after();
  ended = [{ id: 'fill', market: 'BTC', at: Date.now(), result: parse('-400'), by: 'stop' }];
  await after();
  night.gotIt();
  const rang = night.read().watch.rang;
  await after(2_000);
  account.held = [];
  await after(20_000);
  expect(night.read().watch.rang).toBe(rang);
});

test('a stop that disappears a second time rings a second time, once the first ring was answered', async () => {
  stopped();
  await after();
  night.ears(true);
  expect(night.ring()).toBeNull();
  await after();
  const gone = async (): Promise<number> => {
    account.stops = [];
    await after(2_000);
    return night.read().watch.rang;
  };
  expect(await gone()).toBe(1);
  await after(5_000);
  expect(night.read().watch.rang).toBe(1);
  night.gotIt();
  stopped();
  await after(2_000);
  expect(await gone()).toBe(2);
});

test('no watch where a ring helps nothing', () => {
  account.cash = { '': 700 };
  news();
  night.ears(true);
  expect(night.read().answer).toMatchObject({ is: 'not yet', offer: null });
  expect(night.ring()).toMatch(/can’t take the place/);
  expect(night.read().watch.on).toBe(false);
});

test('money that comes in lets the past nights be worked out again', async () => {
  const flat = parse('50000');
  const first = Math.floor(NOW / HOUR) * HOUR - 48 * HOUR;
  hours = Array.from({ length: 48 }, (_, i) => ({
    openMs: first + i * HOUR,
    open: flat,
    high: flat,
    low: justBeforeBack(first + i * HOUR) ? parse('37500') : flat,
    close: flat,
  }));
  await after(3_000);
  expect(night.read().nights?.forced).toBe(2);
  account.cash = { '': 30_000 };
  await after(10_000);
  expect(night.read().nights?.forced).toBe(0);
});

test('a position that is gone without a trade that says why rings after ten seconds', async () => {
  goToBed();
  await after();
  account.held = [];
  await after(9_000);
  expect(words()).toEqual([]);
  await after(4_000);
  expect(words()).toEqual([expect.stringMatching(/BTC position is gone/)]);
});

test('a stop cancelled in the very second the night is over still rings', async () => {
  stopped();
  account.cash = { '': 18_000 };
  const nearly = new Date(NOW + 5 * MINUTE);
  const typed = `${String(nearly.getHours()).padStart(2, '0')}:${String(nearly.getMinutes()).padStart(2, '0')}`;
  expect(night.comeBack(typed)).toBe(true);
  // A second position without a stop, so that there is something to ring for.
  account.held.push({ ...account.held[0]!, id: 'ETH', size: -0.1, mark: 2_000, entry: 2_000, book: [[2_000, 100]] });
  goToBed();
  await after(5 * MINUTE - 1_000);
  expect(words()).toEqual([]);
  account.stops = [];
  await after(2_000);
  expect(words()).toEqual(['BTC has no stop.']);
});

test('an order for coins that is replaced by a dearer one rings when the ring would come too late', async () => {
  account = new Exchange('one for all');
  account.held = [
    { id: 'BTC', size: 1, mark: 50_000, entry: 50_000, leverage: 25, shared: true, own: 0, funding: 0, book: [[49_999, 100]] },
  ];
  account.cash = { USDC: 14_000 };
  account.buys = [{ id: 'PURR/USDC', size: 100, price: 20 }];
  goToBed();
  await after(5_000);
  expect(words()).toEqual([]);
  account.buys = [{ id: 'PURR/USDC', size: 100, price: 110 }];
  await after(2_000);
  expect(words()).toHaveLength(1);
  expect(words()[0]).toMatch(/moved\. My ring would come too late/);
});

test('sub-accounts are a doubt until the person says that they know them', async () => {
  stopped();
  account.cash = { '': 18_000 };
  const { account: seen, ...rest } = account.reading(NOW);
  last = { ...rest, account: { ...seen, terms: { ...seen.terms, subAccountsInUse: 1 } } };
  await after();
  expect(night.read().answer).toMatchObject({ is: 'cant tell', doubts: [{ what: 'other account' }] });
  night.know();
  expect(night.read().answer?.is).toBe('go');
});

test('a computer that slept looks back, and rings for a price that came and went meanwhile', async () => {
  goToBed();
  await after();
  const named = price();
  const asked: unknown[] = [];
  between = async (...what) => {
    asked.push(what);
    return { low: parse(String(named - 10)), high: parse('50100') };
  };
  vi.setSystemTime(Date.now() + 20 * MINUTE);
  await after(2_000);
  expect(asked).toHaveLength(1);
  expect(words()).toContainEqual(expect.stringMatching(/^BTC reached .+ while I couldn’t see/));
  expect(night.read().watch).toMatchObject({ ringing: true, missed: 20 });
});

test.each([
  ['the time to be back has passed', 0],
  ['the night was made longer', 5],
])('a ring that would come too late is still said after %s', async (_, longer) => {
  const clockAt = (ms: number): string => {
    const at = new Date(ms);
    return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  };
  Object.assign(account.held[0]!, { mark: 100_000, entry: 100_000, leverage: 20, funding: 0.002, book: [[99_999, 500]] });
  account.cash = { '': 25_000 };
  expect(night.comeBack(clockAt(NOW + 2 * MINUTE))).toBe(true);
  goToBed();
  if (longer > 0) night.comeBack(clockAt(NOW - 5 * MINUTE));
  // What a whole day more would cost is no news of this night.
  await after(5 * MINUTE);
  expect(words()).toEqual([]);
  account.held[0]!.mark = 99_500;
  account.cash = { '': 9_000 };
  await after(2_000);
  expect(words()).toEqual([expect.stringMatching(/My ring would come too late/)]);
});

// Catches: a ring that is offered while the nights that speak against it are still on their way, and nights counted without a coin.
test('while past prices are on their way it says so, counts no night and offers no ring, and what they say then holds', async () => {
  hours = null;
  account.held.push({ ...account.held[0]!, id: 'ETH', size: 1, mark: 2_000, entry: 2_000, book: [[2_000, 100]] });
  const offers = new Set<string | null | undefined>();
  night.onChange(() => offers.add(night.read().answer?.offer));
  await after(3_000);
  expect(night.read().answer).toMatchObject({
    is: 'not yet',
    offer: null,
    wait: 'I’m still reading the past prices of BTC and ETH. Then I can say whether a ring would come in time.',
  });
  night.ears(true);
  expect(night.ring()).toMatch(/^I’m still reading the past prices/);
  expect(night.read().nights).toMatchObject({ nights: [], reading: ['BTC', 'ETH'], read: { have: 0, of: 2 } });

  const flat = parse('50000');
  const first = Math.floor(NOW / HOUR) * HOUR - 48 * HOUR;
  hours = Array.from({ length: 48 }, (_, i) => ({
    openMs: first + i * HOUR,
    open: flat,
    high: flat,
    low: justBeforeBack(first + i * HOUR) ? parse('37500') : flat,
    close: flat,
  }));
  await after(3_000);
  expect(night.read().answer).toMatchObject({ is: 'not yet', offer: null, wait: null });
  expect(night.read().answer!.why[0]!.words).toMatch(/On \d+ of \d+ nights my ring might have come /);
  expect(offers).toEqual(new Set([null]));
});

// Catches: a yes that stands on a ring never tried on the past prices of a position opened meanwhile.
test('a position that is new while somebody is away takes the yes back until its past is read, without a sound of its own', async () => {
  goToBed();
  await after();
  hours = null;
  await after();
  expect(night.read().answer).toMatchObject({ is: 'not yet', why: [{ what: 'history' }] });
  expect(words()).toEqual([]);
  hours = [];
  await after();
  expect(night.read().answer?.is).toBe('ring');
});

// Catches: a night that stays silent about a lost stop because the position can't be closed by force.
test('a stop that is gone rings also where the position could fall to zero without a forced close', async () => {
  stopped();
  account.cash = { '': 60_000 };
  await after();
  night.ears(true);
  expect(night.ring()).toBeNull();
  await after();
  account.stops = [];
  await after(2_000);
  expect(night.read().answer?.is).toBe('go');
  expect(words()).toEqual(['The stops of BTC cover only 0% of it now, not 100%.']);
});
