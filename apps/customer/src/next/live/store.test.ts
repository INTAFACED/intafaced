import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Known } from '../plug';
import {
  asIn,
  countsPersonal,
  derive,
  lensNow,
  lensOn,
  opensWallet,
  lazyLive,
  lingering,
  live,
  LOADING,
  perKeyLately,
  reached,
  toldOnce,
  type Answer,
  type Store,
} from './store';

/** A store the test changes by hand. It tells the ones that watch it in the order in which they came. */
function source<T>(first: T): Store<T> & { set(next: T): void } {
  let now = first;
  const watchers = new Set<() => void>();
  return {
    read: () => now,
    watch(onChange) {
      watchers.add(onChange);
      return () => void watchers.delete(onChange);
    },
    set(next) {
      now = next;
      for (const watcher of watchers) watcher();
    },
  };
}

/** What a screen that watches this figure shows: it looks again only when it is told. */
function screen<T>(figure: Store<T>) {
  const page = { shows: figure.read(), told: 0 };
  figure.watch(() => {
    page.shows = figure.read();
    page.told += 1;
  });
  return page;
}

// Catches: a closed position that stays on the page, because the warnings heard of the close first and read the positions before the list did (#17114).
describe('a figure that something else reads first', () => {
  it('still tells its own watchers', () => {
    const held = source(['long 0.1 ETH']);
    const positions = live(
      () => 'my wallet',
      (get) => ({ value: get(held), at: 1 }),
    );
    const danger = derive((get) => ({ open: get(held).length, listed: get(positions) }));
    danger.watch(() => undefined);
    const list = screen(positions);
    held.set([]);
    expect(list.shows).toEqual({ is: 'known', value: [], at: 1 });
    expect(list.told).toBe(1);
  });

  it('tells them too when the value is back where it was, and one of them saw it in between', () => {
    const size = source(1);
    const other = source(0);
    const twice = derive((get) => get(size) * 2);
    const sum = derive((get) => get(other) + get(twice));
    // it hears of the size before `twice` does: `sum` reads the new size, and then the size goes back
    size.watch(() => {
      if (size.read() !== 5) return;
      other.set(100);
      size.set(1);
    });
    const page = screen(sum);
    size.set(5);
    expect(sum.read()).toBe(102);
    expect(page.shows).toBe(102);
  });

  // Catches: a figure that stays old because the short way to "nothing changed" missed a source. Any graph, any order, some read in between.
  it('is always what its sources make of it, and is told once for each change', () => {
    let seed = 7;
    const roll = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 40; round += 1) {
      const sources = Array.from({ length: 4 }, () => source(roll(6)));
      const all: Store<number>[] = [...sources];
      const truth: (() => number)[] = sources.map((one) => () => one.read());
      for (let i = 0; i < 12; i += 1) {
        const [a, b, c, by] = [roll(all.length), roll(all.length), roll(all.length), 1 + roll(3)];
        // what it reads depends on what it read, and often it comes out the same
        const work = (get: (at: number) => number): number => Math.floor((get(a) % 2 === 0 ? get(b) : get(c)) / by) + (get(a) % by);
        const own = derive((get) => work((at) => get(all[at]!)));
        // some stand in a wrapping of their own, as every answer that lingers does
        all.push(roll(3) === 0 ? lingering(own, 0) : own);
        truth.push(() => work((at) => truth[at]!()));
      }
      const pages = all.map((one, at) => (roll(3) === 0 ? null : { at, page: screen(one), was: truth[at]!(), changes: 0 }));
      for (let step = 0; step < 25; step += 1) {
        const moved = sources[roll(sources.length)]!;
        moved.set((moved.read() + 1 + roll(5)) % 6);
        if (roll(2) === 0) for (const one of all) if (roll(4) === 0) one.read();
        for (const one of pages) {
          if (!one) continue;
          const now = truth[one.at]!();
          if (now !== one.was) one.changes += 1;
          one.was = now;
          expect(one.page).toEqual({ shows: now, told: one.changes });
        }
        for (const [at, one] of all.entries()) expect(one.read()).toBe(truth[at]!());
      }
    }
  });

  // Catches: a figure that rests on what a source said a moment too late: it would never be worked out again.
  it('is worked out again when a source changed while it was being made', () => {
    const price = source(1);
    const shown = derive((get) => get(price));
    let comes = true;
    const sum = derive((get) => {
      const seen = get(shown);
      if (comes) price.set(2);
      comes = false;
      shown.read();
      return seen * 10;
    });
    expect(sum.read()).toBe(10);
    expect(sum.read()).toBe(20);
  });

  // Catches: an open desk that works a quarter of the time only to see that nothing changed, because each price was asked for along every way to it.
  it('asks each source a few times, however many ways lead to it', () => {
    const [price, quiet] = [source(0), source(0)];
    let asked = 0;
    const counted: Store<number> = { ...price, read: () => ((asked += 1), price.read()) };
    let below: Store<number>[] = [derive((get) => get(counted) + get(quiet)), derive((get) => get(quiet) - get(counted))];
    for (let i = 0; i < 12; i += 1) {
      const [a, b] = below as [Store<number>, Store<number>];
      below = [derive((get) => get(a) + get(b)), derive((get) => get(a) - get(b))];
    }
    const page = screen(below[0]!);
    asked = 0;
    price.set(1);
    expect(page.told).toBe(1);
    // 25 figures stand on it, along 8,192 ways
    expect(asked).toBeLessThan(200);
    asked = 0;
    below[0]!.read();
    expect(asked).toBe(1);
  });

  // Catches: the wallet of the one before, shown to whoever hears of the new person first, because a figure that is watched trusted that it would be told.
  it('is right also for one who hears of the change before the figure does', () => {
    const who = source('ann');
    const wallet = derive((get) => `${get(who)}'s wallet`);
    const shown = lingering(
      derive((get) => get(wallet)),
      0,
    );
    const heard: string[] = [];
    who.watch(() => heard.push(shown.read()));
    const page = screen(shown);
    expect(shown.read()).toBe("ann's wallet");
    who.set('bob');
    expect(heard).toEqual(["bob's wallet"]);
    expect(page).toEqual({ shows: "bob's wallet", told: 1 });
  });

  it('says nothing when what it says is the same', () => {
    const price = source('100.04');
    const whole = derive((get) => ({ shown: get(price).split('.')[0] }));
    const page = screen(whole);
    price.set('100.09');
    expect(page.told).toBe(0);
    price.set('101.00');
    expect(page).toEqual({ shows: { shown: '101' }, told: 1 });
  });
});

// Catches: the desk asking everything again that Home had read a second before, and a read that goes on for good once nobody looks.
it('keeps a read going from one screen to the next, and ends it once nobody came', () => {
  vi.useFakeTimers();
  let open = 0;
  const one = lingering<number>({ read: () => 1, watch: () => ((open += 1), () => void (open -= 1)) }, 20_000);
  const home = one.watch(() => undefined);
  home();
  vi.advanceTimersByTime(8_000);
  expect(open).toBe(1);
  const desk = one.watch(() => undefined);
  vi.advanceTimersByTime(60_000);
  expect(open).toBe(2);
  desk();
  desk();
  vi.advanceTimersByTime(20_000);
  expect(open).toBe(0);
  vi.useRealTimers();
});

// Catches: every search somebody ever typed into Activity kept for as long as the page is open, each with its hundred lines.
// Catches: a check over the whole account that runs at every new price, and one that then hears of a closed trade or of the last price too late.
describe('a judgement with a pace of its own', () => {
  afterEach(() => vi.useRealTimers());
  it('is judged again seldom for a price, at once for a trade, and as of now for who only asks', () => {
    vi.useFakeTimers();
    const [price, trades] = [source(100), source('long 1')];
    let worked = 0;
    const judged = derive(
      (get) => {
        worked += 1;
        return `${get(trades)} at ${get(price)}`;
      },
      { everyMs: 1_000, but: trades },
    );
    // nobody watches yet
    price.set(101);
    expect(judged.read()).toBe('long 1 at 101');
    const said = derive((get) => `${get(judged)}, seen at ${get(price)}`);
    const [page, whole] = [screen(judged), screen(said)];
    vi.advanceTimersByTime(5_000);

    worked = 0;
    for (let i = 1; i <= 40; i += 1) {
      price.set(200 + i);
      vi.advanceTimersByTime(50);
    }
    expect(worked).toBeLessThanOrEqual(3);
    trades.set('long 2');
    expect(page.shows).toBe('long 2 at 240');
    price.set(300);
    expect(page.shows).toBe('long 2 at 240');
    expect(whole.shows).toBe('long 2 at 240, seen at 300');
    // the last price is never left out
    vi.advanceTimersByTime(1_000);
    expect(page.shows).toBe('long 2 at 300');
    expect(whole.shows).toBe('long 2 at 300, seen at 300');
  });
});

describe('questions somebody types', () => {
  const asks = (most: number) => {
    const made: string[] = [];
    const ask = perKeyLately((key) => (made.push(key), source(key)), most);
    return { ask, made };
  };

  it('keeps the last few and lets the older ones go', () => {
    const { ask, made } = asks(3);
    for (let i = 0; i < 1000; i++) ask(`q${i}`).watch(() => undefined)();
    made.length = 0;
    for (const key of ['q997', 'q998', 'q999', 'q0']) ask(key);
    expect(made).toEqual(['q0']);
  });

  it('never lets go of one that is watched, and tells it what is new', () => {
    const { ask, made } = asks(1);
    const list = ask('btc');
    const [first, second] = [list.watch(() => undefined), vi.fn()];
    const off = list.watch(second);
    // one of the two leaves, and says so twice
    first();
    first();
    for (let i = 0; i < 50; i++) ask(`q${i}`);
    expect(ask('btc')).toBe(list);
    (ask('btc') as ReturnType<typeof source>).set('new');
    expect(second).toHaveBeenCalledTimes(1);
    off();
    ask('a');
    ask('b');
    made.length = 0;
    ask('btc');
    expect(made).toEqual(['btc']);
  });
});

describe('an answer whose code comes later', () => {
  const said = (value: number): Known<number> => ({ is: 'known', value, at: 0 });

  // Catches: a start that fetches it all the same, a screen that goes on loading, and one that is told after it left.
  it('is fetched once somebody watches, once for all of them, and told until they leave', async () => {
    const real = source(said(1));
    const [stops, watch] = [vi.fn(), real.watch];
    real.watch = (tell) => {
      const stop = watch(tell);
      return () => {
        stops();
        stop();
      };
    };
    const load = vi.fn(async () => real);
    const one = lazyLive(load);
    expect(one.read()).toEqual({ is: 'loading' });
    expect(load).not.toHaveBeenCalled();

    const [tell, gone] = [vi.fn(), vi.fn()];
    const leave = one.watch(tell);
    one.watch(gone)();
    expect([load.mock.calls.length, one.read().is]).toEqual([1, 'loading']);
    await vi.waitFor(() => expect(tell).toHaveBeenCalledTimes(1));
    expect(one.read()).toBe(real.read());

    real.set(said(2));
    expect([tell.mock.calls.length, one.read()]).toEqual([2, said(2)]);
    leave();
    leave();
    real.set(said(3));
    expect([tell.mock.calls.length, gone.mock.calls.length, stops.mock.calls.length]).toEqual([2, 0, 1]);

    // whoever comes back has it at once
    const again = screen(one);
    real.set(said(4));
    expect([again.shows, again.told, load.mock.calls.length]).toEqual([said(4), 1, 1]);
  });

  // Catches: a file that didn't come, and a page that says "loading" for ever or can never get it again.
  it('says so when its code did not come, and the next one who watches gets it', async () => {
    const logged = vi.fn();
    vi.stubGlobal('reportError', logged);
    const load = vi.fn(async (): Promise<Store<Known<number>>> => source(said(1)));
    load.mockRejectedValueOnce(new Error('no line'));
    const one = lazyLive(load);
    const first = screen(one);
    await vi.waitFor(() => expect(first.shows.is).toBe('unknown'));
    expect([first.told, load.mock.calls.length, logged.mock.calls.length]).toEqual([1, 1, 1]);

    const second = screen(one);
    await vi.waitFor(() => expect(second.shows).toEqual(said(1)));
    expect([first.shows, load.mock.calls.length]).toEqual([said(1), 2]);
    vi.unstubAllGlobals();
  });
});

describe('a figure that stands only for a while', () => {
  // Catches: a figure that stays for ever because nothing that it is read from changes any more, and one that is kept as an old one although it can't be true.
  it('goes by itself when its time is over, and leaves no old one behind', () => {
    vi.useFakeTimers();
    const over = Date.now() + 60_000;
    const own = source<Answer<number>>({ value: 7, at: 1 });
    const one = live(
      () => 'ann',
      (get): Answer<number> => {
        const now = get(own);
        return 'value' in now || !get(reached(over)) ? now : { missing: 'unread', why: 'Nobody knows.', over: true };
      },
    );
    const page = screen(one);
    own.set(LOADING);
    vi.advanceTimersByTime(59_000);
    expect(page.shows).toEqual({ is: 'old', value: 7, at: 1 });
    vi.advanceTimersByTime(1_000);
    expect(page.shows).toEqual({ is: 'unknown', why: 'Nobody knows.' });
    own.set(LOADING);
    expect(one.read()).toEqual({ is: 'unknown', why: 'Nobody knows.' });
    own.set({ value: 8, at: 2 });
    expect(page.shows).toEqual({ is: 'known', value: 8, at: 2 });
    vi.useRealTimers();
  });
});

describe('the parts of one answer', () => {
  const parts = () => {
    const prices = Array.from({ length: 20 }, () => source(0));
    const each = prices.map((one) => toldOnce(one));
    const count = vi.fn((get: <U>(one: Store<U>) => U) => each.reduce((sum, one) => sum + get(one), 0));
    return { prices, each, count, sum: derive(count) };
  };

  // Catches: a year of past worth counted again for each of twenty markets that came in one answer, a quarter of a second on a phone.
  it('are counted once, after the last, and whoever asks before that gets the newest', () => {
    vi.useFakeTimers();
    const { prices, count, sum } = parts();
    const page = screen(sum);
    count.mockClear();
    for (const one of prices) one.set(1);
    expect(count).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect([page.shows, page.told, count.mock.calls.length]).toEqual([20, 1, 1]);

    prices[0]!.set(5);
    expect(sum.read()).toBe(24);
    vi.runAllTimers();
    expect([page.shows, page.told]).toEqual([24, 2]);
    vi.useRealTimers();
  });

  // Catches: a page that was left and is told all the same, and one that fails and keeps the news from everybody after it.
  it('are told to nobody who has left, and to all others also when one of them fails', () => {
    vi.useFakeTimers();
    const { prices, each } = parts();
    const [left, stays] = [vi.fn(), vi.fn()];
    const leave = each[0]!.watch(left);
    each[1]!.watch(() => {
      throw new Error('a screen that broke');
    });
    each[2]!.watch(stays);
    const [first, second] = [each[3]!.watch(stays), each[4]!.watch(stays)];
    for (const one of prices) one.set(1);
    leave();
    first();
    first();
    second();
    expect(() => vi.runAllTimers()).toThrow('a screen that broke');
    vi.runAllTimers();
    expect([left.mock.calls.length, stays.mock.calls.length]).toEqual([0, 1]);
    vi.useRealTimers();
  });
});

describe('the same figure as another wallet of theirs sees it', () => {
  const wallet = (address: string) => ({ address });
  const open = source(wallet('0xann'));
  opensWallet(open, wallet);
  const holds = new Map([
    ['0xann', source(1)],
    ['0xmade', source(20)],
  ]);
  const savings = source(300);
  const price = source(2);
  let priced = 0;
  const twice = derive((get) => ((priced += 1), get(price) * 2));
  const worth = derive((get) => get(holds.get(get(open).address)!) * get(twice) + (countsPersonal() ? get(savings) : 0));
  const [home, brought] = [lensOn('0xmade', true), lensOn('0xann', false)];
  const all = derive((get) => get(asIn(home, worth)) + get(asIn(brought, worth)));

  // Catches: a sum over two wallets in which both are the open one, or which changes when the other one is opened, or has their savings twice.
  it('is the same whichever is open, and has what belongs to no wallet once', () => {
    expect([worth.read(), all.read()]).toEqual([304, 20 * 4 + 300 + 4]);
    open.set(wallet('0xmade'));
    expect([worth.read(), all.read()]).toEqual([380, 384]);
    open.set(wallet('0xann'));
    expect([worth.read(), all.read()]).toEqual([304, 384]);
    // what has nothing to do with a wallet is worked out once for all of them
    expect(priced).toBe(1);
  });

  // Catches: a total that stands still when a price moves or something arrives in the wallet that isn't open.
  it('hears of what happens in each of them, and nobody who listens looks through another wallet', () => {
    const heard: unknown[] = [];
    const stop = all.watch(() => heard.push([all.read(), lensNow()]));
    holds.get('0xmade')!.set(21);
    expect(heard).toEqual([[388, null]]);
    price.set(3);
    expect(heard.at(-1)).toEqual([22 * 6 + 300, null]);
    stop();
  });
});
