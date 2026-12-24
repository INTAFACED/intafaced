import { describe, expect, it, vi } from 'vitest';
import { cell } from './cell';
import { derive, lingering, live, perKeyLately, type Store } from './store';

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

// Catches: a page that takes a whole core with nobody touching it, because a look at one figure went down every way to every read (three months of
// trades have thousands of ways), and the other way round a figure that stays what it was because it was looked at a moment before it changed.
describe('one look at many figures', () => {
  /** Each level is made from the one below it twice, so there are 2 to the power of 12 ways down. */
  const tower = (floor: Store<number>) => {
    let worked = 0;
    let top: Store<number> = floor;
    for (let level = 0; level < 12; level += 1) {
      const below = top;
      const [left, right] = [derive((get) => get(below) + 1), derive((get) => get(below) + 1)];
      top = derive((get) => ((worked += 1), get(left) + get(right)));
    }
    return { top, worked: () => worked };
  };
  const counted = (floor: Store<number>) => {
    let reads = 0;
    return { ...floor, read: () => ((reads += 1), floor.read()), reads: () => reads };
  };

  it('asks every read a few times and not once for each way to it', () => {
    const floor = source(1);
    const seen = counted(floor);
    const { top, worked } = tower(seen);
    top.watch(() => undefined);
    const before = seen.reads();
    top.read();
    expect(seen.reads() - before).toBeLessThanOrEqual(2);
    const were = worked();
    floor.set(2);
    expect(seen.reads() - before).toBeLessThanOrEqual(12);
    expect(worked() - were).toBe(12);
  });

  it('sees at once what changed since the last look, also when nobody was told', () => {
    let now = 1;
    const quiet: Store<number> = { read: () => now, watch: () => () => undefined };
    const { top } = tower(quiet);
    top.watch(() => undefined);
    const was = top.read();
    now = 2;
    expect(top.read() - was).toBe(2 ** 12);
  });

  it('sees what somebody changes in the middle of it', () => {
    const size = source(1);
    const own = cell<number>({ is: 'known', value: 1, at: 0 });
    const shown = derive((get) => ('value' in get(own) ? get(own) : null));
    const both = derive((get) => [get(size), get(shown)] as const);
    const heard: unknown[] = [];
    shown.watch(() => undefined);
    // hears of the size while others still wait to be told, writes, and looks again
    derive((get) => get(size)).watch(() => {
      shown.read();
      own.set({ is: 'known', value: size.read() * 10, at: 0 });
      heard.push(both.read());
    });
    size.set(2);
    expect(heard).toEqual([[2, { is: 'known', value: 20, at: 0 }]]);
  });

  it('goes on after something in it broke', () => {
    const size = source(1);
    const breaks = derive((get) => {
      if (get(size) === 2) throw new Error('unreadable');
      return get(size);
    });
    const page = derive((get) => get(size) * 2);
    page.watch(() => undefined);
    expect(breaks.read()).toBe(1);
    size.set(2);
    expect(() => breaks.read()).toThrow('unreadable');
    size.set(3);
    expect([breaks.read(), page.read()]).toEqual([3, 6]);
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
