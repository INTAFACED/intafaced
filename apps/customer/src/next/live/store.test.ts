import { describe, expect, it } from 'vitest';
import { derive, live, type Store } from './store';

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
