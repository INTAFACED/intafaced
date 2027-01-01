// @vitest-environment happy-dom
/** The list of Activity where it hasn't filled its room. Nothing has a height here unless a test gives it one, so its end is always near and it has to read to the last line. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Known, Live, Plug, Trade } from '../../plug.ts';
import type { Activity, Day, Drawn, Line, Money } from '../../plug/money.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Lead } from './activity-best.tsx';
import { NOTHING, RoomIs, keyDay, midnight, plusDays, type Kind, type Lamp, type Room } from './activity-look.ts';
import { List } from './activity-list.tsx';
import { ActivityRoom } from './activity.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const HOUR = 3_600_000,
  PAGE = 100;
const partial = <T,>(some: Partial<T>): T => some as T;
/** One payment an hour, the newest first. */
const paid = (n: number): Line[] =>
  Array.from({ length: n }, (_, i) =>
    partial<Line>({ id: `paid ${i}`, what: 'funding', words: 'BTC funding', at: (9_000 - i) * HOUR, effect: '-0.01', fee: '0' }),
  );
/** What the engine gives: the first hundred lines, and a hundred more for each time it is asked. */
function reading(lines: readonly Line[], known = true) {
  let many = PAGE,
    now: Known<Activity> = { is: 'loading' };
  const all = new Set<() => void>(),
    tell = (): void => {
      now = {
        is: 'known',
        at: 0,
        value: partial<Activity>({
          lines: lines.slice(0, many),
          more: lines.length > many,
          gaps: [],
          sums: partial<Activity['sums']>({ lines: lines.length, in: '0', out: '0', net: '0', closed: '0', funding: '0', earned: '0' }),
        }),
      };
      all.forEach((f) => f());
    };
  if (known) tell();
  const live: Live<Activity> & { older(): Promise<boolean> } = {
    read: () => now,
    watch: (f) => (all.add(f), () => void all.delete(f)),
    older() {
      if (now.is !== 'known' || !now.value.more) return Promise.resolve(false);
      many += PAGE;
      tell();
      return Promise.resolve(true);
    },
  };
  return { live, tell };
}
const lamp: Lamp = { read: () => null, watch: () => () => {}, light: () => {} };
let root: Root, box: HTMLElement;
/** A room so tall that every line of the test is in sight of it, and stands on the page. */
const tall = (): void => void vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(30_000);
const choose = (
  kind: Kind,
  of: Record<string, ReturnType<typeof reading>>,
  more: Partial<Room['look']> = {},
  days: ReadonlyMap<string, Day> = new Map(),
): Promise<void> => {
  const plug = (plugs[0] ??= partial<Plug>({
    markets: still({ is: 'known', value: [], at: 0 }),
    money: partial<Money>({ activity: (ask) => of[ask?.what ?? 'all']!.live }),
  }));
  return act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <RoomIs.Provider value={{ look: { ...NOTHING, kind, ...more }, put: () => {}, lamp }}>
          <List days={days} trades={[]} />
        </RoomIs.Provider>
      </HouseIs.Provider>,
    ),
  );
};
const plugs: Plug[] = [],
  lines = (): number => box.querySelectorAll('[data-line]').length;
beforeEach(() => {
  plugs.length = 0;
  box = document.createElement('div');
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
});

// Catches: Enter on an unread chart and a keyboard selection following a row number into the wrong day after a refresh.
test('a day can be opened only while it is there, by keyboard or pointer', () => {
  let opened: number | undefined;
  const room: Room = { look: NOTHING, lamp, put: ({ span }) => void (opened = span?.from) };
  const today = midnight(Date.now());
  const all = Array.from({ length: 6 }, (_, i): Day => ({
    at: plusDays(today, i - 5),
    closed: '1',
    funding: '0',
    fees: '0',
    booked: '1',
    cents: '1',
    soFar: String(i + 1),
    won: 0,
    lost: 0,
  }));
  const show = (days: Day[]) =>
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug: partial<Plug>({}) })}>
          <RoomIs.Provider value={room}>
            <Lead read={!!days.length} days={days} trades={new Map()} name="What trading made" left={[]} />
          </RoomIs.Provider>
        </HouseIs.Provider>,
      ),
    );
  const slider = () => box.querySelector<HTMLElement>('[role="slider"]')!;
  const press = (key: string) => act(() => void slider().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
  show([]);
  expect(box.querySelector('.a-course')).not.toBeNull();
  expect(slider()).toBeNull();
  show(all);
  press('ArrowLeft');
  expect(slider().getAttribute('aria-valuenow')).toBe('5');
  show(all.slice(2));
  expect(slider().getAttribute('aria-valuenow')).toBe('3');
  press('Enter');
  expect(opened).toBe(all[4]!.at);
  show(all.slice(0, 4));
  expect(slider().getAttribute('aria-valuenow')).toBe('4');
  press(' ');
  expect(opened).toBe(all[3]!.at);
  act(() => slider().click());
  expect(opened).toBe(all[0]!.at);
  show([]);
  expect(slider()).toBeNull();
});

// Catches: "Trading made −$6.07" over blocks and "and 4 more" that come to −$5.39, because a coin that was sold is in the figure and in no block (seen on the
// beta, #19153).
test('the blocks of what ended come to the figure above them, coins that were sold included', () => {
  const at = midnight(Date.now()),
    trade = (id: string, result: string): Trade =>
      partial<Trade>({ id, market: 'BTC-PERP', side: 'long', result, closedAt: at + Number(id) * HOUR, openedAt: at, ended: 'by hand' }),
    ended = ['-3.004', '-2.668', '0.1', '0.1', '0.05', '0.034'].map((made, i) => trade(String(i + 1), made)),
    day = (cents: string, booked = cents): Day =>
      partial<Day>({
        at,
        closed: booked,
        funding: '0',
        fees: '0',
        booked,
        cents,
        soFar: booked,
        won: 4,
        lost: 2,
        markets: [{ market: 'HYPE/USDC', booked: '-0.677', sold: true }],
      });
  // Room for so many blocks.
  const wide = (blocks: number) => vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(blocks * 78);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly tell: () => void) {}
      observe(): void {
        this.tell();
      }
      disconnect(): void {}
    },
  );
  const stands = (blocks: number, days: Day[], trades = ended) => {
    wide(blocks);
    act(() => root.unmount());
    root = createRoot(box);
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug: partial<Plug>({ markets: still({ is: 'known', value: [], at: 0 }) }) })}>
          <RoomIs.Provider value={{ look: NOTHING, lamp, put: () => {} }}>
            <Lead read days={days} trades={new Map([['today', trades]])} name="Trading made" left={[]} />
          </RoomIs.Provider>
        </HouseIs.Provider>,
      ),
    );
    // Without the letters that stand for a coin's picture.
    return [...box.querySelectorAll('.a-few button')].map((one) => one.textContent.replace(/^[A-Z]+(?=[−+])/, ''));
  };
  try {
    // −3.00 − 2.67 − 0.40 is −6.07
    expect(stands(3, [day('-6.07', '-6.065')])).toEqual(['−$3.00', '−$2.67', 'and 5 more−$0.40']);
    // With room for all of them the coin has a block of its own.
    expect(stands(9, [day('-6.07', '-6.065')])).toEqual(['−$0.68', '−$3.00', '−$2.67', '+$0.10', '+$0.10', '+$0.05', '+$0.03']);
    // Funding of a trade that is still open is in the figure as well: it is said, and it takes no block away in silence.
    expect(stands(9, [day('-6.17', '-6.165')]).at(-1)).toBe('open trades, fees−$0.10');
    expect(stands(3, [day('-6.17', '-6.165')])).toEqual(['−$3.00', '−$2.67', 'and 5 more, fees−$0.50']);
    expect(stands(3, [day('-0.68', '-0.677')], [])).toEqual(['−$0.68']);
    // No room for a block: "and 7 more" beside nothing would only say the figure above again.
    expect(stands(1, [day('-6.07', '-6.065')])).toEqual([]);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

// Catches: a tall screen that stops at "Earlier" less than half-way down, because the next lines came while the last reading still ran (#17933).
test('a list reads on until its room is full, page after page', async () => {
  tall();
  await choose('funding', { funding: reading(paid(350)) });
  expect(lines()).toBe(350);
  expect(box.textContent).not.toContain('Earlier');
});

// Catches: the lines of the filter before, still standing while the next ones are read, counted as if these had been read on already.
test('another filter reads on too, also when its first lines come late', async () => {
  tall();
  const funding = reading(paid(350), false),
    of = { all: reading(paid(620)), funding };
  await choose('all', of);
  await choose('funding', of);
  await act(async () => funding.tell());
  expect(lines()).toBe(350);
  expect(box.textContent).not.toContain('Earlier');
});

// Catches: eight sources that didn't answer, each a line of its own above the list, which pushed it away under the hand (a walk on the beta, 25 Dec 2026).
test('what is still being read is one line under the list, and nothing stands above the first line', async () => {
  const eight = Array.from({ length: 8 }, (_, i) => `TEST list ${i} couldn’t be read`),
    now: Known<Activity> = { is: 'known', at: 0, value: { lines: paid(1), sums: null, gaps: [], coming: eight, more: false } },
    live = { read: () => now, watch: () => () => {}, older: () => Promise.resolve(false) };
  await choose('funding', { funding: { live, tell: () => {} } });
  expect(box.querySelector('.a-lines')!.firstElementChild!.querySelectorAll('[data-line]')).toHaveLength(1);
  expect(box.querySelector('.a-lines')!.textContent).not.toContain('TEST list');
  const rest = box.querySelector('.rest')!;
  expect(rest.textContent).toBe('Still reading 8 more lists.');
  act(() => rest.querySelector('button')!.click());
  for (const one of eight) expect(rest.textContent).toContain(one);
});

// Catches: "Nothing fits" under the Funding filter right above "Still reading one more list." (#19589).
test('a filter says that nothing fits only once every list was read', async () => {
  const says = async (coming?: readonly string[]): Promise<string> => {
    const now: Known<Activity> = {
        is: 'known',
        at: 0,
        value: { lines: [], sums: null, gaps: [], more: false, ...(coming ? { coming } : {}) },
      },
      live = { read: () => now, watch: () => () => {}, older: () => Promise.resolve(false) };
    plugs.length = 0;
    await choose('funding', { funding: { live, tell: () => {} } });
    return box.textContent;
  };
  const waits = await says(['Funding couldn’t be read']);
  expect(waits).not.toContain('Nothing fits');
  expect(waits).toContain('Still reading one more list.');
  expect(await says()).toContain('Nothing fits');
});

// Catches: Activity cut a fill to four digits on futures and five on coins (#17772). Neither path uses the detail view's formatter.
test('a late fill keeps its full six significant digits in each kind of market', async () => {
  const fill = (market: string, size: string) =>
    partial<Line>({
      id: market,
      what: 'trade',
      market,
      words: `${market} sold`,
      more: `${size} at 60`,
      at: HOUR,
      amount: '2',
      effect: '1.99',
      fee: '0.01',
    });
  const trades = reading([fill('SOL-PERP', '121.457'), fill('SOL-USDC', '432.195')], false);
  await choose('trades', { trades });
  expect(lines()).toBe(0);
  await act(async () => trades.tell());
  const rows = Array.from(box.querySelectorAll('[data-line]'), (row) => row.textContent);
  expect(rows).toEqual([expect.stringContaining('121.457'), expect.stringContaining('432.195')]);
});

// Catches: Frame-1 30-row slice triggering older() before expansion, pulling the entire 600-line history on mount.
test('first-frame row slice does not auto-page or trigger older() on scroll before expansion', async () => {
  const frames: FrameRequestCallback[] = [];
  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frames.push(cb);
    return frames.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  let olderCalls = 0;
  const base = reading(paid(600));
  const tracked = {
    ...base,
    live: {
      ...base.live,
      older: () => {
        olderCalls += 1;
        return base.live.older();
      },
    },
  };
  try {
    await choose('funding', { funding: tracked });
    expect(lines()).toBe(30);
    expect(olderCalls).toBe(0);
    const scroller = box.querySelector('.a-lines')!;
    act(() => scroller.dispatchEvent(new Event('scroll')));
    expect(olderCalls).toBe(0);
    // Simulate a tall list once expanded (1000px remaining below viewport): expanding to 100 must NOT pull pages 2-6.
    Object.defineProperty(scroller, 'clientHeight', { value: 3000, configurable: true });
    Object.defineProperty(scroller, 'scrollHeight', { value: 4000, configurable: true });
    Object.defineProperty(scroller, 'scrollTop', { value: 0, configurable: true });
    await act(async () => {
      for (const fn of frames.splice(0)) fn(16);
    });
    expect(lines()).toBe(100);
    expect(olderCalls).toBe(0);
  } finally {
    vi.stubGlobal('requestAnimationFrame', origRaf);
    vi.stubGlobal('cancelAnimationFrame', origCancel);
  }
});

// Catches: Activity of a busy account standing still for a third of a second, because all of its thousands of lines were on the page at once (#19955); and what a
// list that keeps only a part of them there can lose: a line that is rolled to, the open one, a day's name or the keyboard's place.
test('of thousands of lines only those near the eye are on the page, and none is out of reach', async () => {
  document.body.append(box);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  const all = paid(5_000),
    now: Known<Activity> = { is: 'known', at: 0, value: partial<Activity>({ lines: all, more: false, gaps: [], sums: null }) },
    of = { funding: { live: { read: () => now, watch: () => () => {}, older: () => Promise.resolve(false) }, tell: () => {} } },
    list = (): HTMLElement => box.querySelector<HTMLElement>('.a-lines')!,
    line = (i: number): HTMLElement | undefined =>
      [...box.querySelectorAll<HTMLElement>('[data-line]')].find((l) => l.dataset['line'] === `paid ${i}`),
    day = (i: number): string => new Date(all[i]!.at).toDateString(),
    /** Where a line begins: a day's name is 32 points high and a line 30. */
    top = (i: number): number => i * 30 + new Set(all.slice(0, i + 1).map((l) => new Date(l.at).toDateString())).size * 32,
    /** The room before a line on the page, as it is laid out: other lines, names of days, and the space of what isn't there. */
    before = (el: HTMLElement): number => {
      let high = 0;
      for (const x of list().querySelectorAll<HTMLElement>('h3, .a-line, [aria-hidden][style*="height"]')) {
        if (x.contains(el)) return high;
        high += x.matches('h3') ? 32 : x.matches('.a-line') ? 30 : parseFloat(x.style.height);
      }
      return -1;
    },
    roll = (y: number): void =>
      act(() => {
        list().scrollTop = y;
        list().dispatchEvent(new Event('scroll'));
      }),
    key = (k: string): void =>
      act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })));
  try {
    await choose('funding', of);
    await vi.waitFor(() => expect(lines()).toBeGreaterThan(30));
    // Rolled to anywhere: every line in sight is there, under the name of its day and exactly where it would stand among all of them.
    for (const first of [0, 700, 2_345, 4_970, 12]) {
      roll(top(first));
      expect(lines()).toBeLessThan(120);
      expect(box.querySelectorAll('.a-lines *').length).toBeLessThan(1_200);
      for (let i = first; i < Math.min(first + 20, all.length); i++) {
        expect(line(i), `line ${i}`).toBeDefined();
        expect(before(line(i)!)).toBe(top(i));
        const named = line(i)!.closest('section')!.querySelector('h3')!.textContent;
        expect(new Date(`${named} ${new Date(all[i]!.at).getFullYear()}`).toDateString()).toBe(day(i));
      }
    }
    // The keyboard keeps its line while the list is rolled away under it, and goes on from there.
    act(() => line(12)!.focus());
    roll(top(3_000));
    expect(document.activeElement).toBe(line(12));
    expect(line(13 + 60)).toBeUndefined();
    key('ArrowDown');
    expect(document.activeElement).toBe(line(13));
    key('ArrowUp');
    key('ArrowUp');
    expect(document.activeElement).toBe(line(11));
    // A line far down that is opened from somewhere else is there at once, open, and is what the list rolls to.
    roll(0);
    const seen = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {});
    await choose('funding', of, { open: 'paid 4000' });
    expect(line(4_000)!.getAttribute('aria-expanded')).toBe('true');
    expect(seen.mock.contexts).toEqual([line(4_000)!.closest('.a-line')]);
    expect(lines()).toBeLessThan(120);
  } finally {
    box.remove();
  }
});

/** The two readings used by the Activity page. */
function pageOf() {
  type Has = { list: Known<Activity>; whole: Known<Drawn> };
  let has: Has = { list: { is: 'loading' }, whole: { is: 'loading' } };
  const all = new Set<() => void>(),
    watch = (f: () => void) => (all.add(f), () => void all.delete(f)),
    lists = new Map<string, Live<Activity> & { older(): Promise<boolean> }>();
  const answers = new Map<string, Known<Activity>>();
  const plug = partial<Plug>({
    markets: still({ is: 'known', value: [], at: 0 }),
    seen: partial<NonNullable<Plug['seen']>>({ activity: { read: () => has.whole, watch } }),
    money: partial<Money>({
      activity: (ask = {}) => {
        const key = ask.what ?? 'all';
        if (!lists.has(key)) lists.set(key, { read: () => answers.get(key) ?? has.list, watch, older: () => Promise.resolve(false) });
        return lists.get(key)!;
      },
    }),
  });
  return {
    answers,
    says: (next: Partial<Has>) =>
      act(async () => {
        has = { ...has, ...next };
        all.forEach((f) => f());
      }),
    open: () =>
      act(async () =>
        root.render(
          <HouseIs.Provider value={partial<House>({ plug })}>
            <ActivityRoom trail={[]} back={() => {}} shut={() => {}} />
          </HouseIs.Provider>,
        ),
      ),
  };
}
const linesOf = (who: string): Line[] =>
  [1, 2].map((i) => partial<Line>({ id: `${who} ${i}`, what: 'trade', words: `${who} sold`, at: i * HOUR, effect: '1', fee: '0' }));
const listOf = (who: string, is: 'known' | 'old' = 'known'): Known<Activity> => ({
  is,
  at: 0,
  value: partial<Activity>({ lines: linesOf(who), more: false, gaps: [], sums: null }),
});
const wholeOf = (who: string, is: 'known' | 'old' = 'known'): Known<Drawn> => ({
  is,
  at: 0,
  value: { days: [], weeks: [], lines: linesOf(who), gaps: [], trades: [], untold: [], more: false },
});
const SIGN_IN = { is: 'unknown', why: 'Sign in to see it.' } as const,
  FAILS = { is: 'unknown', why: 'The exchange isn’t answering right now.' } as const;
const press = (name: string): Promise<void> =>
  act(async () => {
    const one = [...box.querySelectorAll<HTMLElement>('[aria-label="What kind"] button, [aria-label="What kind"] [role]')].find(
      (x) => x.textContent === name,
    )!;
    one.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    one.click();
  });

// Catches: the summary and list disagreeing when a reading changes.
test('the list follows the current reading and its summary', async () => {
  tall();
  const page = pageOf();
  await page.says({ list: listOf('FIRST'), whole: wholeOf('FIRST') });
  await page.open();
  expect(box.textContent).toContain('FIRST sold');
  await page.says({ list: SIGN_IN, whole: SIGN_IN });
  expect(box.textContent).not.toContain('FIRST');
  expect(box.querySelector('.a-lines')!.textContent).toContain('Sign in to see it.');
  expect(lines()).toBe(0);
  await page.says({ list: FAILS, whole: FAILS });
  expect(box.textContent).not.toContain('FIRST');
  await page.says({ list: listOf('FIRST'), whole: wholeOf('FIRST') });
  await page.says({ list: FAILS, whole: wholeOf('SECOND', 'old') });
  expect(box.textContent).not.toContain('FIRST');
  expect(box.textContent).toContain('SECOND sold');
  await page.says({ list: listOf('SECOND'), whole: wholeOf('SECOND') });
  expect(box.textContent).not.toContain('FIRST');
});

// Catches: a blank list between readings.
test('the last complete reading stays visible during a refresh', async () => {
  tall();
  const page = pageOf();
  await page.says({ whole: wholeOf('FIRST', 'old') });
  await page.open();
  expect(lines()).toBe(2);
  await page.says({ list: listOf('FIRST') });
  expect(lines()).toBe(2);
  await page.says({ list: listOf('FIRST', 'old'), whole: wholeOf('FIRST', 'old') });
  expect(lines()).toBe(2);
});

// Catches: the same rows under two different filters.
test('a filter without a reading has no rows', async () => {
  tall();
  const page = pageOf();
  await page.says({ list: listOf('FIRST'), whole: wholeOf('FIRST') });
  await page.open();
  page.answers.set('funding', FAILS);
  await press('Funding');
  expect(box.textContent).toContain('Funding, hour by hour');
  expect(box.textContent).not.toContain('FIRST');
});

// Catches: the sole funding line reads −$1.72 under a day worth −$1.71 (#20104).
test.each([1, 2])('the only row, made from %i funding payments, uses its day’s cents in the list and on selection', async (n) => {
  const at = midnight(Date.now());
  const day = partial<Day>({ at, booked: '-1.716', cents: '-1.71', closed: '0', fees: '0', funding: '-1.716' });
  const days = new Map([[new Date(at).toDateString(), day]]);
  const entries = paid(n).map((l, i) => {
    const amount = n === 1 ? '-1.716' : '-0.858';
    return { ...l, amount, effect: amount, at: at + (4 - i) * HOUR };
  });
  const { live } = reading(entries);
  const plug = partial<Plug>({ markets: still({ is: 'known', value: [], at: 0 }), money: partial<Money>({ activity: () => live }) });
  for (const span of [null, { from: at, to: plusDays(at, 1), name: 'Today' }]) {
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <RoomIs.Provider value={{ look: { ...NOTHING, span }, put: () => {}, lamp }}>
            <List days={days} trades={[]} />
          </RoomIs.Provider>
        </HouseIs.Provider>,
      ),
    );
    expect(box.querySelector(span ? '.a-head b' : 'h3 span')?.textContent).toBe('−$1.71');
    expect(box.querySelector('[data-line] .n')?.textContent).toBe('−$1.71');
  }
});

// Catches: the laptop naming a forced close only once its whole trade is read, and never one of a part of a trade (#20330).
test('a close the exchange forced says so before its trade is read', async () => {
  tall();
  const sold = (id: string, more: Partial<Line> = {}): Line =>
    partial<Line>({
      id,
      what: 'trade',
      words: 'ETH-PERP sold',
      market: 'ETH-PERP',
      at: 9_000 * HOUR,
      amount: '-1',
      effect: '-1',
      fee: '0',
      ...more,
    });
  await choose('all', { all: reading([sold('own'), sold('forced', { liquidation: true })]) });
  expect([...box.querySelectorAll('[data-line] .name')].map((name) => name.textContent)).toEqual(['ETH sold', 'ETH sold · Liquidation']);
});

// Catches: a heading over what fits a search that says another figure than its only line.
test.each([
  ['8.34', partial<Line>({ words: 'ETH-PERP sold', more: '1 at 2000', effect: '-7.08', fee: '1.26', trade: 'eth' }), '-8.34', '−$8.34'],
  [
    '0.0353',
    partial<Line>({ words: 'ETH-PERP bought', more: '1 at 2000', amount: '0', effect: '-0.0353', fee: '0.0353' }),
    '-0.0353',
    '$0.0353 fee',
  ],
] as const)('what fits %s says the figure of its only line', async (text, more, comesTo, says) => {
  tall();
  const at = midnight(Date.now()) + HOUR,
    line = {
      ...partial<Line>({ id: 'one', what: 'trade', market: 'ETH-PERP', asset: 'USDC', at, amount: '-5.82', state: 'done' }),
      ...more,
    },
    trade = partial<Trade>({ id: 'eth', market: 'ETH-PERP', size: '1', openedAt: at - 48 * HOUR, closedAt: at, result: '-8.34' }),
    // what the day booked is rounded another way, and is no reason to say another figure
    day = partial<Day>({ at: midnight(at), booked: line.effect!, cents: '-0.03' }),
    value = partial<Activity>({
      lines: [line],
      more: false,
      gaps: [],
      comesTo,
      sums: partial<Activity['sums']>({ lines: 1, in: '0', out: '0', net: line.effect!, closed: '0', funding: '0', earned: line.effect! }),
    }),
    live = { ...still<Activity>({ is: 'known', value, at: 0 }), older: () => Promise.resolve(false) },
    plug = partial<Plug>({ markets: still({ is: 'known', value: [], at: 0 }), money: partial<Money>({ activity: () => live }) });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <RoomIs.Provider value={{ look: { ...NOTHING, text }, put: () => {}, lamp }}>
          <List days={new Map([[new Date(at).toDateString(), day]])} trades={[trade]} />
        </RoomIs.Provider>
      </HouseIs.Provider>,
    ),
  );
  expect(box.querySelector('[data-line] .n')?.textContent).toBe(says);
  expect(box.querySelector('.a-head b')?.textContent).toBe(`−${says.replace(/^−| fee$/g, '')}`);
});

// Catches: "on its way" where the amount belongs, so that $800 set aside for the rent stood in no figure of the page, and a day's −$1.00 of fees read as all the cash that moved.
test('money that waits shows its amount, and a day says which figure is trades and fees', async () => {
  const at = midnight(Date.now()) + HOUR,
    line = (more: Partial<Line>): Line =>
      partial<Line>({ at, what: 'withdrawal', state: 'on its way', fee: '0', effect: '0', asset: 'USDC', more: null, ...more }),
    rent = line({ id: 'rent', words: 'Set aside for Rent, due 2 Jan', amount: '-800' }),
    studio = line({ id: 'studio', words: 'Payment to Studio', amount: '-210.05' }),
    fee = line({ id: 'fee', what: 'funding', state: 'done', words: 'BTC funding', amount: '-1', effect: '-1' }),
    made = partial<Day>({ at: midnight(at), booked: '-1', cents: '-1' });
  tall();
  const show = (lines: Line[]) => choose('all', { all: reading(lines) }, {}, new Map([[keyDay(at), made]]));
  await show([rent, studio, fee]);
  const said = (id: string) => box.querySelector(`[data-line="${id}"]`)?.textContent;
  expect(said('rent')).toMatch(/^Set aside for Rent, due 2 Jan−\$800\.00/);
  expect(said('studio')).toMatch(/^Payment to Studioon its way−\$210\.05/);
  expect(box.querySelector('h3')?.textContent).toMatch(/trades and fees−\$1\.00$/);
  // Where only trading stands under it, the figure needs no name.
  plugs.length = 0;
  await show([fee]);
  expect(box.querySelector('h3')?.textContent).toMatch(/−\$1\.00$/);
  expect(box.querySelector('h3')?.textContent).not.toContain('trades and fees');
});

// Catches: "Funding $0.00" on top of the page for the minutes in which an hour was taken and its rate isn't published (#21876).
test('funding that is taken and not told yet is never zero', async () => {
  const today = midnight(Date.now());
  const made: Day = {
    at: today,
    closed: '0',
    funding: '0',
    pending: 1,
    fees: '-2.09',
    booked: '-2.09',
    cents: '-2.09',
    soFar: '-2.09',
    won: 0,
    lost: 0,
  };
  const waits = partial<Line>({
    id: 'funding-pending:1',
    what: 'funding',
    words: 'Funding for 11:00',
    at: today + 1,
    market: null,
    amount: null,
    effect: null,
    fee: '0',
    state: 'done',
    pending: true,
  });
  const paidNow = partial<Line>({ ...waits, id: 'paid', words: 'BTC-PERP funding', market: 'BTC-PERP', amount: '-1', effect: '-1' });
  const { pending: _not, ...told } = paidNow;
  tall();
  await choose('all', { all: reading([waits, told]) }, {}, new Map([[keyDay(today), made]]));
  expect(box.querySelector('h3')!.textContent).toMatch(/1 amount pending.*−\$2\.09/);
  expect([...box.querySelectorAll('.a-line')].map((one) => one.textContent)).toEqual([
    expect.stringMatching(/^Funding for 11:00.*amount pending/),
    expect.stringMatching(/−\$1\.00/),
  ]);
  const head = (days: readonly Day[]) => {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug: partial<Plug>({}) })}>
          <RoomIs.Provider value={{ look: NOTHING, put: () => {}, lamp }}>
            <Lead history="some" read days={days} trades={new Map()} name="Today" left={[]} />
          </RoomIs.Provider>
        </HouseIs.Provider>,
      ),
    );
    return [box.querySelector('.a-facts')!.textContent, box.querySelector('.a-made')!.textContent];
  };
  expect(head([made])).toEqual([expect.stringContaining('FundingPending'), expect.stringContaining('1 amount pending')]);
  expect(head([{ ...made, funding: '-1', booked: '-3.09', cents: '-3.09' }])[0]).toContain('Funding so far−$1.00');
  const { pending: _told, ...whole } = made;
  expect(head([whole]).join()).not.toMatch(/pending/i);
});
