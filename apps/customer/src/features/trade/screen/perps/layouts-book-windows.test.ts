import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deskLayoutsValueSchema, type DeskLayoutsValue, type DeskLinkContext } from '@intafaced/contracts/desk-layouts-preferences';
import { CONFLICT, type RecordIo } from '../../../watchlists';
import type { BookWindow } from './layouts-book-device';
import { createLayoutsBook, LAYOUTS_KEY, RETRY_MS, type LayoutsBook } from './layouts-book';
import {
  activeLayout,
  createLayout,
  firstLayouts,
  moveBorder,
  renameLayout,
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
const arrange = (name: string, to: number) => (held: PerpLayouts) => ({
  ...held,
  layouts: held.layouts.map((one) => (one.name === name ? { ...one, desk: moveBorder(one.desk, '', to) } : one)),
});
const intervalOf = (tab: Tab, name: string) => named(tab, name).desk.panels.find((panel) => panel.id === 'chart')!.settings.interval;
const withInterval = (name: string, interval: string) => (held: PerpLayouts) => ({
  ...held,
  layouts: held.layouts.map((one) => (one.name === name ? { ...one, desk: withSettings(one.desk, 'chart', { interval }) } : one)),
});
const border = (tab: Tab, name: string) => named(tab, name).desk.panels.find((panel) => panel.id === 'order')!.grid.x;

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
});

describe('a save that fails', () => {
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
});
