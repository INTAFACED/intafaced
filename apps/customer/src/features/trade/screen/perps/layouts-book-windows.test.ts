import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deskLayoutsValueSchema, type DeskLayoutsValue, type DeskLinkContext } from '@intafaced/contracts/desk-layouts-preferences';
import { CONFLICT, type RecordIo } from '../../../watchlists';
import type { BookWindow } from './layouts-book-device';
import { iconOf, moveLayout, withIcon } from './layouts-book-merge';
import { createLayoutsBook, LAYOUTS_KEY, RETRY_MS, type LayoutsBook } from './layouts-book';
import {
  activeLayout,
  addPanel,
  chooseIn,
  createLayout,
  deleteLayout,
  firstLayouts,
  leftOn,
  moveBorder,
  renameLayout,
  showing,
  switchTo,
  withDesk,
  withSettings,
  type PerpLayouts,
} from './layouts';

const on = (symbol: string): DeskLinkContext => ({ symbol, venue: 'test-venue', kind: 'perpetual' });
const MARKETS = { desk: on('BTC-PERP'), other: on('ETH-PERP') };
const NAMES = {
  trade: 'Trade',
  'chart-focus': 'Chart focus',
  'two-charts': 'Two charts',
  scanner: 'Scanner',
  pnl: 'P&L',
  options: 'Options',
};
const first = () => firstLayouts(NAMES, MARKETS);
const ok = <T>(value: T | string): T => {
  if (typeof value === 'string') throw new Error(`refused: ${value}`);
  return value;
};

function account() {
  const held = {
    version: 0,
    value: null as DeskLayoutsValue | null,
    down: false,
    refuse: null as string | null,
    reads: 0,
    writes: 0,
    asked: 0,
    onItsWay: null as Promise<void> | null,
  };
  const io: RecordIo<DeskLayoutsValue> = {
    read: async () => {
      held.reads += 1;
      return held.down ? null : structuredClone({ version: held.version, value: held.value });
    },
    write: async (next, ifVersion) => {
      held.asked += 1;
      if (held.onItsWay) await held.onItsWay;
      if (held.down) return { ok: false, code: 'unreachable' };
      if (held.refuse) return { ok: false, code: held.refuse };
      if (ifVersion !== held.version) return { ok: false, code: CONFLICT };
      held.value = deskLayoutsValueSchema.parse(JSON.parse(JSON.stringify(next)));
      held.version += 1;
      held.writes += 1;
      return { ok: true, version: held.version, value: structuredClone(held.value) };
    },
  };
  return { held, io, names: () => held.value?.perps?.layouts.map((one) => one.name) };
}

interface Tab {
  heard: Set<(key: string) => void>;
  returns: Set<() => void>;
  leaves: Set<() => void>;
  memory: Map<string, string>;
  busy: boolean;
  book: LayoutsBook;
}

function computer() {
  const kept = new Map<string, string>();
  const tabs: Tab[] = [];
  const room = { most: Infinity, deaf: false };
  const storageOf = (kept_: Map<string, string>) => ({
    getItem: (key: string) => kept_.get(key) ?? null,
    setItem: (key: string, value: string) => void kept_.set(key, value),
  });
  const openTab = async (
    user: { id: string; io: RecordIo<DeskLayoutsValue> } | null,
    { layout = null as string | null, memory = new Map<string, string>() } = {},
  ) => {
    const tab: Omit<Tab, 'book'> = { heard: new Set(), returns: new Set(), leaves: new Set(), memory, busy: false };
    const on_ =
      <T>(set: Set<T>) =>
      (listener: T) => {
        set.add(listener);
        return () => void set.delete(listener);
      };
    const here: BookWindow = {
      memory: () => storageOf(memory),
      onOtherWindow: on_(tab.heard),
      onReturn: on_(tab.returns),
      onLeave: on_(tab.leaves),
      busy: () => tab.busy,
    };
    const book = createLayoutsBook({
      userId: user?.id ?? null,
      io: user?.io ?? null,
      storage: () => ({
        getItem: (key) => kept.get(key) ?? null,
        setItem: (key, value) => {
          if (value.length > room.most) throw new Error('QuotaExceededError');
          kept.set(key, value);
          if (room.deaf) return;
          queueMicrotask(() => {
            for (const other of tabs) if (other !== tab) for (const listener of other.heard) listener(key);
          });
        },
      }),
      requestedLayout: layout,
      names: NAMES,
      chartSettings: () => ({ interval: '1h', range: null }),
      here,
    });
    const opened: Tab = Object.assign(tab, { book });
    tabs.push(opened);
    book.start();
    await elapse();
    return opened;
  };
  const crash = (tab: Tab) => {
    tab.heard.clear();
    tab.returns.clear();
    tab.leaves.clear();
  };
  return { kept, room, openTab, crash };
}

const elapse = (ms = 1_000) => vi.advanceTimersByTimeAsync(ms);
const names = (tab: Tab) => tab.book.view().layouts?.layouts.map((one) => one.name);
const named = (tab: Tab, name: string) => {
  const found = tab.book.view().layouts!.layouts.find((one) => one.name === name);
  if (!found) throw new Error(`no layout ${name} in ${names(tab)?.join()}`);
  return found;
};
const press = (tab: Tab, update: (held: PerpLayouts) => PerpLayouts) => tab.book.change(update, tab.book.firstOf(first()));
const make = (name: string) => (held: PerpLayouts) => {
  const made = ok(createLayout(held, 'two-charts', name, MARKETS));
  return withDesk(made, moveBorder(activeLayout(made).desk, '', 17));
};
const goTo = (name: string) => (held: PerpLayouts) => switchTo(held, held.layouts.find((one) => one.name === name)!.id);
const rename = (from: string, to: string) => (held: PerpLayouts) =>
  ok(renameLayout(held, held.layouts.find((one) => one.name === from)!.id, to));
const remove = (name: string) => (held: PerpLayouts) => ok(deleteLayout(held, held.layouts.find((one) => one.name === name)!.id));
const arrange = (name: string, to: number) => (held: PerpLayouts) => ({
  ...held,
  layouts: held.layouts.map((one) => (one.name === name ? { ...one, desk: moveBorder(one.desk, '', to) } : one)),
});
const onMarket = (panel: string, symbol: string) => (held: PerpLayouts) => {
  const { desk } = activeLayout(held);
  return withDesk(held, chooseIn(desk, panel, on(symbol), MARKETS.desk).desk);
};
const intervalOf = (tab: Tab, name: string) => named(tab, name).desk.panels.find((panel) => panel.id === 'chart')!.settings.interval;
const withInterval = (name: string, interval: string) => (held: PerpLayouts) => ({
  ...held,
  layouts: held.layouts.map((one) => (one.name === name ? { ...one, desk: withSettings(one.desk, 'chart', { interval }) } : one)),
});
const border = (tab: Tab, name: string) => named(tab, name).desk.panels.find((panel) => panel.id === 'order')!.grid.x;
const blue = (tab: Tab) => activeLayout(tab.book.view().layouts!).desk.links!.groups.blue!.symbol;

beforeEach(() => void vi.useFakeTimers({ now: new Date('2026-12-22T04:00:00Z') }));
afterEach(() => void vi.useRealTimers());

const WHO = [
  ['signed out', false],
  ['signed in', true],
] as const;

describe.each(WHO)('two windows on one computer, %s', (_who, signedIn) => {
  const setUp = async () => {
    const a = account();
    const user = signedIn ? { id: 'a', io: a.io } : null;
    const mac = computer();
    const one = await mac.openTab(user);
    press(one, make('Scalp'));
    await elapse();
    const two = await mac.openTab(user, { layout: named(one, 'Scalp').id });
    return { a, user, mac, one, two };
  };

  // Catches: a second window that keeps showing, and later saves, a layout the trader already deleted or renamed.
  it('a layout made, renamed, moved or deleted in one shows in the other', async () => {
    const { one, two } = await setUp();
    press(two, make('Swing'));
    await elapse(10);
    expect(names(one)).toEqual([...Object.values(NAMES), 'Scalp', 'Swing']);
    press(one, rename('Swing', 'Breakout'));
    press(one, (held) => moveLayout(held, held.layouts.find((each) => each.name === 'Breakout')!.id, 0));
    await elapse(10);
    expect(names(two)).toEqual(['Breakout', ...Object.values(NAMES), 'Scalp']);
    press(two, remove('Options'));
    await elapse(10);
    expect(names(one)).toEqual(names(two));
    expect(names(one)).not.toContain('Options');
  });

  // Catches: one window's change to a layout silently overwritten by the other's; both saves succeed.
  it('changes to different parts of one layout are both kept, even when neither window heard the other', async () => {
    const { user, mac, one, two } = await setUp();
    press(one, goTo('Scalp'));
    mac.room.deaf = true;
    press(one, arrange('Scalp', 14));
    press(two, withInterval('Scalp', '4h'));
    press(one, rename('Scalp', 'Scalping'));
    const later = await mac.openTab(user);
    expect([border(later, 'Scalping'), intervalOf(later, 'Scalping')]).toEqual([14, '4h']);
  });

  // Catches: one window's market jumping to the other's while a trader is about to order; every symbol is a valid one.
  it('each keeps its own markets on the same layout, through a change in the other and through a reload', async () => {
    const { user, mac, one, two } = await setUp();
    press(one, goTo('Scalp'));
    press(one, onMarket('chart-2', 'SOL-PERP'));
    await elapse();
    press(two, onMarket('chart-2', 'XAU-PERP'));
    await elapse();
    expect([blue(one), blue(two)]).toEqual(['SOL-PERP', 'XAU-PERP']);
    press(two, arrange('Scalp', 13));
    await elapse();
    expect([blue(one), border(one, 'Scalp')]).toEqual(['SOL-PERP', 13]);
    press(one, withInterval('Scalp', '15m'));
    await elapse();
    expect([blue(two), intervalOf(two, 'Scalp')]).toEqual(['XAU-PERP', '15m']);
    one.book.stop();
    const reloaded = await mac.openTab(user, { memory: one.memory });
    expect(blue(reloaded)).toBe('SOL-PERP');
  });

  // Catches: a reload that opens the other window's layout, so the trader finds another desk than the one they left.
  it('each reload opens the layout that window was on, not the other one’s', async () => {
    const { user, mac, one, two } = await setUp();
    press(one, goTo('Scanner'));
    press(two, goTo('Options'));
    await elapse();
    const reloaded = await mac.openTab(user, { memory: one.memory });
    expect(activeLayout(reloaded.book.view().layouts!).name).toBe('Scanner');
  });

  // Catches: a layout lost only when two saves cross, which no single-window check can show.
  it('writes that cross at the same instant both survive', async () => {
    const { user, mac, one, two } = await setUp();
    press(one, goTo('Trade'));
    await elapse();
    const key = signedIn ? `${LAYOUTS_KEY}:a` : LAYOUTS_KEY;
    const stale = mac.kept.get(key)!;
    mac.room.deaf = true;
    press(one, arrange('Trade', 15));
    mac.kept.set(key, stale);
    press(two, arrange('Scalp', 13));
    for (const listener of one.heard) listener(key);
    for (const listener of two.heard) listener(key);
    const later = await mac.openTab(user);
    expect([border(later, 'Scalp'), later.book.view().layouts!.layouts[0]!.desk]).toEqual([13, named(one, 'Trade').desk]);
  });

  // Catches: the layout on screen vanishing without a word, with no way back.
  it('a layout deleted in the other window while this one shows it says so and can be brought back as it was', async () => {
    const { one, two } = await setUp();
    press(two, arrange('Scalp', 15));
    await elapse();
    press(one, remove('Scalp'));
    await elapse(10);
    expect(two.book.view().notice).toMatchObject({ kind: 'deleted-elsewhere', name: 'Scalp' });
    expect(names(two)).not.toContain('Scalp');
    two.book.bringBack((two.book.view().notice as { id: string }).id);
    await elapse();
    expect([border(one, 'Scalp'), border(two, 'Scalp')]).toEqual([15, 15]);
    expect(activeLayout(two.book.view().layouts!).name).toBe('Scalp');
  });

  // Catches: the ticket redrawn from under a half-typed order by a change made in another window.
  it('a change from another window waits while an order is being written', async () => {
    const { one, two } = await setUp();
    two.busy = true;
    press(one, arrange('Scalp', 15));
    await elapse();
    expect(border(two, 'Scalp')).toBe(17);
    two.busy = false;
    await elapse();
    expect(border(two, 'Scalp')).toBe(15);
  });
});

describe('a deleted layout', () => {
  // Catches: a restored layout that lands at the end or under a new address, so its saved links open nothing.
  it.each(WHO)('comes back in its own place with its own address, %s', async (_who, signedIn) => {
    const a = account();
    const user = signedIn ? { id: 'a', io: a.io } : null;
    const mac = computer();
    const tab = await mac.openTab(user);
    press(tab, make('Scalp'));
    press(tab, (held) => moveLayout(held, held.active, 2));
    await elapse();
    const { id } = named(tab, 'Scalp');
    const before = names(tab);
    press(tab, remove('Scalp'));
    await elapse();
    expect(tab.book.view().notice).toEqual({ kind: 'deleted', id, name: 'Scalp' });
    const reopened = await mac.openTab(user);
    expect(names(reopened)).not.toContain('Scalp');
    reopened.book.bringBack(id);
    await elapse();
    expect(names(reopened)).toEqual(before);
    expect(named(reopened, 'Scalp').id).toBe(id);
    if (signedIn) expect(a.names()).toEqual(before);
  });
});

describe('the same account on two computers', () => {
  const setUp = async () => {
    const a = account();
    const user = { id: 'a', io: a.io };
    const [mac, pc] = [computer(), computer()];
    const one = await mac.openTab(user);
    press(one, make('Scalp'));
    await elapse();
    const two = await pc.openTab(user);
    return { a, user, mac, pc, one, two };
  };
  const offline = { refuse: 'unavailable' };

  // Catches: a window left open for days that saves its old copy over the newer one from another computer.
  it('coming back to a window shows what the other computer changed', async () => {
    const { one, two } = await setUp();
    press(two, make('Swing'));
    await elapse(6_000);
    for (const back of one.returns) back();
    await elapse();
    expect(names(one)).toContain('Swing');
  });

  // Catches: an offline change that replaces the whole layout when the connection returns, instead of its own part.
  it('changes to different parts of one layout, one made offline, are both kept', async () => {
    const { a, one, two } = await setUp();
    press(one, withInterval('Scalp', '4h'));
    a.held.refuse = offline.refuse;
    await elapse(600);
    a.held.refuse = null;
    press(two, arrange('Scalp', 15));
    await elapse(600);
    await elapse(RETRY_MS[0]);
    const third = await computer().openTab({ id: 'a', io: a.io });
    expect([border(third, 'Scalp'), intervalOf(third, 'Scalp')]).toEqual([15, '4h']);
  });

  // Catches: the older of two arrangements thrown away without offering it back.
  it('two rearrangements of one layout: the newer opens everywhere, and the older one can be kept beside it', async () => {
    const { a, user, one, two, mac } = await setUp();
    a.held.refuse = offline.refuse;
    press(one, arrange('Scalp', 15));
    await elapse(600);
    a.held.refuse = null;
    press(two, arrange('Scalp', 14));
    await elapse(600);
    mac.crash(one);
    const back = await mac.openTab(user);
    expect(border(back, 'Scalp')).toBe(14);
    expect(back.book.view().notice).toMatchObject({ kind: 'replaced', name: 'Scalp' });
    back.book.bringBack(named(back, 'Scalp').id);
    await elapse();
    expect([border(back, 'Scalp'), border(back, 'Scalp 2')]).toEqual([14, 15]);
    expect(a.names()).toContain('Scalp 2');
  });

  // Catches: a tab made meanwhile that is dropped or thrown to the end when the order from elsewhere arrives.
  it('an order of tabs chosen on one opens on the other, a tab made meanwhile keeping its neighbour', async () => {
    const { a, one, two } = await setUp();
    a.held.refuse = offline.refuse;
    press(one, (held) => moveLayout(held, held.layouts.find((each) => each.name === 'Scalp')!.id, 0));
    await elapse(600);
    a.held.refuse = null;
    press(two, make('Swing'));
    await elapse(600);
    await elapse(RETRY_MS[0]);
    expect(a.names()).toEqual(['Scalp', 'Swing', ...Object.values(NAMES)]);
  });

  // Catches: a deleted layout that comes back by itself, or an offline change to it that disappears unsaid.
  it('a layout changed offline that was deleted elsewhere stays deleted, says so and can be brought back', async () => {
    const { a, one, two } = await setUp();
    a.held.refuse = offline.refuse;
    press(one, arrange('Scalp', 15));
    await elapse(600);
    a.held.refuse = null;
    press(two, remove('Scalp'));
    await elapse(600);
    await elapse(RETRY_MS[0]);
    expect(a.names()).toEqual(Object.values(NAMES));
    expect(one.book.view().notice).toMatchObject({ kind: 'deleted-elsewhere', name: 'Scalp' });
    one.book.bringBack((one.book.view().notice as { id: string }).id);
    await elapse();
    expect(a.names()).toContain('Scalp');
    expect(border(one, 'Scalp')).toBe(15);
  });
});

describe('a save that fails', () => {
  // Catches: a failed save that is never tried again, so the change is gone at the next reload.
  it('says so, then tries again by itself until it is kept', async () => {
    const a = account();
    const tab = await computer().openTab({ id: 'a', io: a.io });
    a.held.down = true;
    press(tab, make('Scalp'));
    await elapse();
    expect(tab.book.view().problem).toEqual({ kind: 'unsaved', code: 'unreachable' });
    a.held.down = false;
    await elapse(RETRY_MS[0]);
    expect(tab.book.view().problem).toBeNull();
    expect(a.names()).toContain('Scalp');
  });

  // Catches: a service that is down asked every few seconds by every open desk, or a desk that waits minutes after it is back.
  it('asks less and less often while the account stays away, and at once when the window comes back', async () => {
    const a = account();
    const tab = await computer().openTab({ id: 'a', io: a.io });
    a.held.down = true;
    press(tab, make('Scalp'));
    const before = a.held.reads;
    await elapse(10 * 60_000);
    expect(a.held.reads - before).toBeLessThan(20);
    a.held.down = false;
    for (const back of tab.returns) back();
    await elapse(200);
    expect(a.names()).toContain('Scalp');
  });

  // Catches: a change lost because the window closed before its save was answered.
  it('a window closed in the middle of a save loses nothing, and the next one finishes it', async () => {
    const a = account();
    const mac = computer();
    const tab = await mac.openTab({ id: 'a', io: a.io });
    let arrive = () => {};
    a.held.onItsWay = new Promise((resolve) => (arrive = resolve));
    press(tab, make('Scalp'));
    await elapse();
    expect(a.held.asked).toBe(1);
    expect(a.held.writes).toBe(0);
    mac.crash(tab);
    a.held.refuse = 'unavailable';
    a.held.onItsWay = null;
    arrive();
    const next = await mac.openTab({ id: 'a', io: a.io });
    expect(names(next)).toContain('Scalp');
    a.held.refuse = null;
    await elapse(RETRY_MS[0]);
    expect(a.names()).toContain('Scalp');
  });

  // Catches: the last change lost because it was still waiting for its moment to be sent when the trader left.
  it('leaving the window sends what is waiting at once', async () => {
    const a = account();
    const tab = await computer().openTab({ id: 'a', io: a.io });
    press(tab, make('Scalp'));
    for (const leave of tab.leaves) leave();
    await elapse(60);
    expect(a.names()).toContain('Scalp');
  });
});

describe('what the browser kept', () => {
  const keep = (mac: ReturnType<typeof computer>, value: unknown) => mac.kept.set(LAYOUTS_KEY, JSON.stringify(value));

  // Catches: one damaged layout that empties the whole desk, or is wiped by the next save.
  it('one layout it can’t read hides only itself, and is still there after a change', async () => {
    const mac = computer();
    const { layouts } = ok(createLayout(first(), 'trade', 'Scalp', MARKETS));
    const newer = { id: 'from-later', name: 'Later', desk: { v: 9, panels: [] } };
    keep(mac, { layouts: [layouts[0], newer, layouts.at(-1)], active: 'layout-7' });
    const tab = await mac.openTab(null);
    expect(names(tab)).toEqual(['Trade', 'Scalp']);
    expect(tab.book.view().hidden).toBe(1);
    press(tab, rename('Scalp', 'Scalping'));
    expect(JSON.parse(mac.kept.get(LAYOUTS_KEY)!).layouts).toContainEqual(newer);
    expect(names(await mac.openTab(null))).toEqual(['Trade', 'Scalping']);
  });

  // Catches: a change that looks saved on a full browser and is gone after the reload.
  it('a browser with no room left says so signed out; signed in, the account keeps the change and nothing is said', async () => {
    const guest = computer();
    guest.room.most = 10;
    const alone = await guest.openTab(null);
    press(alone, make('Scalp'));
    expect(alone.book.view().unkept).toBe(true);
    expect(names(alone)).toContain('Scalp');
    guest.room.most = Infinity;
    press(alone, rename('Scalp', 'Scalping'));
    expect(alone.book.view().unkept).toBe(false);

    const a = account();
    const full = computer();
    full.room.most = 10;
    const tab = await full.openTab({ id: 'a', io: a.io });
    press(tab, make('Scalp'));
    await elapse();
    expect(a.names()).toContain('Scalp');
    expect(tab.book.view()).toMatchObject({ unkept: false, problem: null });
  });

  // Catches: a layout over the limit refused by the server and lost without a word.
  it('a hundred layouts open, save and refuse one more out loud', async () => {
    const a = account();
    const tab = await computer().openTab({ id: 'a', io: a.io });
    for (let n = 7; n <= 100; n += 1) press(tab, (held) => ok(createLayout(held, 'trade', `Desk ${n}`, MARKETS)));
    await elapse();
    expect(a.names()).toHaveLength(100);
    press(tab, (held) => ({ ...held, layouts: [...held.layouts, { ...held.layouts[0]!, id: 'one-more', name: 'One more' }] }));
    expect(tab.book.view().notice).toEqual({ kind: 'full' });
    expect(names(tab)).toHaveLength(100);
    const again = await computer().openTab({ id: 'a', io: a.io });
    expect(names(again)).toHaveLength(100);
  });
});

describe('a layout’s icon', () => {
  // Catches: an icon dropped when a panel changes, because the save rebuilt the layout from its panels alone.
  it('comes with it to another computer, and survives a panel being removed or added', async () => {
    const a = account();
    const tab = await computer().openTab({ id: 'a', io: a.io });
    press(tab, make('Scalp'));
    press(tab, (held) => withDesk(held, withIcon(activeLayout(held).desk, 'flame')));
    press(tab, (held) => withDesk(held, addPanel(activeLayout(held).desk, 'depth', MARKETS.desk)));
    await elapse();
    const other = await computer().openTab({ id: 'a', io: a.io });
    expect(iconOf(named(other, 'Scalp').desk)).toBe('flame');
    expect(iconOf(named(other, 'Trade').desk)).toBe('grid');
  });

  // Catches: a signed-out trader's icon lost at the first sign-in, because an untouched preset counts as unchanged.
  it('a preset given only an icon joins the account at the first sign-in', async () => {
    const a = account();
    const there = await computer().openTab({ id: 'a', io: a.io });
    press(there, make('Scalp'));
    await elapse();
    const mac = computer();
    const guest = await mac.openTab(null);
    press(guest, (held) => withDesk(held, withIcon(activeLayout(held).desk, 'moon')));
    const tab = await mac.openTab({ id: 'a', io: a.io });
    expect(tab.book.view().layouts!.layouts.map((one) => iconOf(one.desk))).toContain('moon');
  });
});

// Catches: a new window that opens on an older market than the last one chosen.
it('the market a layout was left on is the last one chosen in any window, for a window opened later', async () => {
  const mac = computer();
  const one = await mac.openTab(null);
  press(one, (held) => showing(held, on('SOL-PERP')));
  const later = await mac.openTab(null);
  expect(leftOn(later.book.view().layouts!)).toBe('SOL-PERP');
});

// Catches: the trader's own layout refused as somebody else's right after they sign in.
it('the layout in the address before signing in is the one shown after, not called somebody else’s', async () => {
  const mac = computer();
  const visitor = await mac.openTab(null);
  press(visitor, make('Scalp'));
  press(visitor, goTo('Scanner'));
  await elapse();
  const address = activeLayout(visitor.book.view().layouts!).id;
  mac.crash(visitor);
  const a = account();
  for (const visit of ['first', 'second']) {
    const member = await mac.openTab({ id: 'a', io: a.io }, { layout: address });
    await elapse(5_000);
    const { layouts, drawnAs } = member.book.view();
    expect(activeLayout(layouts!).name, visit).toBe('Scanner');
    expect(drawnAs[layouts!.active], visit).toBe(address);
    mac.crash(member);
  }
});
