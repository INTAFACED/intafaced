import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deskLayoutCount,
  deskLayoutsValueSchema,
  EMPTY_DESK_LAYOUTS,
  type DeskLayoutsValue,
  type DeskLinkContext,
} from '@intafaced/contracts/desk-layouts-preferences';
import { CONFLICT, type RecordIo } from '../../../watchlists';
import { REPLY_UNKNOWN } from '../../../preferences';
import { createLayoutsBook, type LayoutsBook, type LayoutsList } from './layouts-book';
import { activeLayout, createLayout, deleteLayout, firstLayouts, moveBorder, showing, withDesk, type PerpLayouts } from './layouts';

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
const PRESETS = Object.values(NAMES);
const first = () => firstLayouts(NAMES, MARKETS);
const ok = <T>(value: T | string): T => {
  if (typeof value === 'string') throw new Error(`refused: ${value}`);
  return value;
};

function account(value: DeskLayoutsValue | null = null) {
  const held = {
    version: value ? 1 : 0,
    value,
    down: false,
    refuse: null as string | null,
    loseReply: false,
    writes: 0,
    cap: null as number | null,
  };
  const io: RecordIo<DeskLayoutsValue> = {
    read: async () => (held.down ? null : structuredClone({ version: held.version, value: held.value })),
    write: async (next, ifVersion) => {
      if (held.refuse) return { ok: false, code: held.refuse };
      const count = deskLayoutCount(next);
      if (held.cap !== null && count > held.cap && count > deskLayoutCount(held.value ?? EMPTY_DESK_LAYOUTS))
        return { ok: false, code: 'identity.desk_layout_cap_exceeded' };
      if (ifVersion !== held.version) return { ok: false, code: CONFLICT };
      held.value = deskLayoutsValueSchema.parse(JSON.parse(JSON.stringify(next)));
      held.version += 1;
      held.writes += 1;
      if (held.loseReply) {
        held.loseReply = false;
        return { ok: false, code: REPLY_UNKNOWN };
      }
      return { ok: true, version: held.version, value: structuredClone(held.value) };
    },
  };
  const names = () => held.value?.perps?.layouts.map((one) => one.name);
  return { held, io, names };
}

function device() {
  const kept = new Map<string, string>();
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  const open = async (
    userId: string | null,
    io: RecordIo<DeskLayoutsValue> | null,
    list?: LayoutsList,
    requestedLayout: string | null = null,
  ) => {
    const book = createLayoutsBook({
      userId,
      io,
      storage: () => storage,
      requestedLayout,
      names: NAMES,
      chartSettings: () => ({ interval: '1h', range: null }),
      ...(list ? { list } : {}),
    });
    book.start();
    await settle();
    return book;
  };
  return { kept, open };
}
const settle = () => vi.advanceTimersByTimeAsync(1_000);
const shown = (book: LayoutsBook) => book.view().layouts;
const names = (book: LayoutsBook) => shown(book)?.layouts.map((one) => one.name);
const named = (book: LayoutsBook, name: string) => shown(book)!.layouts.find((one) => one.name === name)!;
const change = async (book: LayoutsBook, update: (held: PerpLayouts) => PerpLayouts) => {
  book.change(update, book.firstOf(first()));
  await settle();
};
const make = (name: string) => (held: PerpLayouts) => {
  const made = ok(createLayout(held, 'chart-focus', name, MARKETS));
  return withDesk(made, moveBorder(activeLayout(made).desk, '', 17));
};
const border = (book: LayoutsBook, name: string) => named(book, name).desk.panels.find((panel) => panel.id === 'order')!.grid.x;
const moveIn = (name: string, to: number) => (held: PerpLayouts) => ({
  ...held,
  layouts: held.layouts.map((one) => (one.name === name ? { ...one, desk: moveBorder(one.desk, '', to) } : one)),
});

beforeEach(() => void vi.useFakeTimers({ now: new Date('2026-12-03T04:00:00Z') }));
afterEach(() => void vi.useRealTimers());

describe("the perp desk's layouts, kept with the account", () => {
  it('a layout made on one device opens on another, on the market, interval and range it was left on; the other account sees none of it', async () => {
    const [a, b] = [account(), account()];
    const [laptop, desktop] = [device(), device()];
    const one = await laptop.open('a', a.io);
    await change(one, make('Scalp'));
    await change(one, (held) => showing(held, on('SOL-PERP')));
    const two = await desktop.open('a', a.io);
    expect(names(two)).toEqual([...PRESETS, 'Scalp']);
    expect(activeLayout(shown(two)!).name).toBe('Scalp');
    expect(border(two, 'Scalp')).toBe(17);
    expect(two.view()).toMatchObject({ waiting: false, opening: 'SOL-PERP', problem: null });
    expect(named(two, 'Scalp').desk.panels.find((panel) => panel.type === 'chart')!.settings).toEqual({ interval: '1h', range: null });
    expect(shown(await laptop.open('b', b.io))).toBeNull();
    expect(shown(await desktop.open('b', b.io))).toBeNull();
    expect(b.held.writes).toBe(0);
  });

  it('a stale save from a second device changes only its own layout, and brings back none deleted since', async () => {
    const a = account();
    const one = await device().open('a', a.io);
    await change(one, make('Scalp'));
    await change(one, make('Swing'));
    const two = await device().open('a', a.io);
    await change(one, moveIn('Scalp', 14));
    await change(one, (held) => ok(deleteLayout(held, held.layouts.find((each) => each.name === 'Two charts')!.id)));
    await change(two, (held) => moveIn('Two charts', 15)(moveIn('Swing', 12)(held)));
    expect(a.names()).toEqual([...PRESETS.filter((name) => name !== 'Two charts'), 'Scalp', 'Swing']);
    expect(names(two)).toEqual(a.names());
    expect([border(two, 'Scalp'), border(two, 'Swing')]).toEqual([14, 12]);
  });

  it('a change kept offline does not replace a newer one to the same layout', async () => {
    const a = account();
    const one = await device().open('a', a.io);
    await change(one, make('Scalp'));
    const two = await device().open('a', a.io);
    a.held.refuse = 'unavailable';
    await change(two, moveIn('Scalp', 12));
    a.held.refuse = null;
    await change(one, moveIn('Scalp', 14));
    two.retry();
    await settle();
    expect([border(one, 'Scalp'), border(two, 'Scalp')]).toEqual([14, 14]);
  });
});

describe("a layout the account keeps that this desk can't draw (#12925)", () => {
  it('is counted, left out of the tabs, and kept with the account through a change', async () => {
    const preset = first().layouts[0]!;
    const newer = {
      ...preset.desk,
      panels: preset.desk.panels.map((panel, i) => (i === 0 ? { ...panel, grid: { ...panel.grid, w: panel.grid.w - 1 } } : panel)),
    };
    const savedAt = '2026-12-01T00:00:00.000Z';
    const a = account({
      ...EMPTY_DESK_LAYOUTS,
      perps: {
        layouts: [
          { id: 'mine', name: 'Mine', desk: preset.desk, savedAt },
          { id: 'newer', name: 'Newer', desk: newer, savedAt },
        ],
        active: 'mine',
      },
    });
    const book = await device().open('a', a.io);
    expect(names(book)).toEqual(['Mine']);
    expect(book.view().hidden).toBe(1);
    await change(book, make('Scalp'));
    expect(a.names()).toEqual(['Mine', 'Newer', 'Scalp']);
    expect(book.view().hidden).toBe(1);
  });
});
