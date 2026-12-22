import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DESK_SPOT_PRESET_IDS,
  deskLayoutCount,
  deskLayoutsValueSchema,
  EMPTY_DESK_LAYOUTS,
  type DeskLayoutsValue,
  type DeskLinkContext,
  type DeskPanelSetting,
  type DeskWorkspaceV2,
} from '@intafaced/contracts/desk-layouts-preferences';
import { CONFLICT, type RecordIo } from '../../../watchlists';
import { REPLY_UNKNOWN } from '../../../preferences';
import { saveAs } from '../desk/saved-layouts';
import { presetLayout } from '../desk/workspace';
import { createLayoutsBook, LAYOUTS_KEY, OPEN_WAIT_MS, SPOT_LAYOUTS_KEY, type LayoutsBook, type LayoutsList } from './layouts-book';
import {
  activeLayout,
  chooseIn,
  createLayout,
  deleteLayout,
  firstLayouts,
  leftOn,
  moveBorder,
  renameLayout,
  showing,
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
  // Catches: picking the displayed market queues a first save during order review. The layout contents alone do not show a write.
  it('only a changed market saves a fresh desk', async () => {
    const a = account();
    const book = await device().open('a', a.io);
    const pick = (next: DeskLinkContext, current: DeskLinkContext) =>
      change(book, (held) => withDesk(held, chooseIn(activeLayout(held).desk, 'markets', next, current).desk));
    await pick(MARKETS.desk, MARKETS.desk);
    expect(a.held.writes).toBe(0);
    await pick(MARKETS.other, MARKETS.desk);
    expect(a.held.writes).toBe(1);
    expect(leftOn(shown(book)!)).toBe('ETH-PERP');
    await pick(MARKETS.other, MARKETS.other);
    expect(a.held.writes).toBe(1);
  });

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

  it('first sign-in, layouts only on the device: they join the account, one saved by today’s build included, and no second account', async () => {
    const [a, b] = [account(), account()];
    const laptop = device();
    const today = ok(createLayout(first(), 'trade', 'Scalp', MARKETS));
    laptop.kept.set(LAYOUTS_KEY, JSON.stringify(today));
    expect(shown(await laptop.open(null, null))!.layouts).toEqual(today.layouts);
    const one = await laptop.open('a', a.io);
    expect(names(one)).toEqual([...PRESETS, 'Scalp']);
    expect(a.names()).toEqual([...PRESETS, 'Scalp']);
    expect(shown(await laptop.open('b', b.io))).toBeNull();
    expect(names(await laptop.open('a', a.io))).toEqual([...PRESETS, 'Scalp']);
    expect(shown(await laptop.open(null, null))!.layouts).toEqual(today.layouts);
  });

  it('first sign-in, layouts only on the account: they open here, and presets nobody arranged here add nothing', async () => {
    const a = account();
    await change(await device().open('a', a.io), make('Scalp'));
    const before = structuredClone(a.held);
    const laptop = device();
    laptop.kept.set(LAYOUTS_KEY, JSON.stringify(first()));
    expect(names(await laptop.open('a', a.io))).toEqual([...PRESETS, 'Scalp']);
    expect(a.held).toEqual(before);
  });

  it('first sign-in, both with the same name: both are kept, the device’s under a free name', async () => {
    const a = account();
    await change(await device().open('a', a.io), make('Scalp'));
    const laptop = device();
    const mine = moveIn('Scalp', 12)(ok(createLayout(first(), 'chart-focus', 'Scalp', MARKETS)));
    laptop.kept.set(LAYOUTS_KEY, JSON.stringify(mine));
    const book = await laptop.open('a', a.io);
    expect(a.names()).toEqual([...PRESETS, 'Scalp', 'Scalp 2']);
    expect([border(book, 'Scalp'), border(book, 'Scalp 2')]).toEqual([17, 12]);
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

  it('a refused save says so, the desk keeps the change on this device, and the next visit saves it', async () => {
    const a = account();
    const laptop = device();
    const book = await laptop.open('a', a.io);
    a.held.refuse = 'identity.desk_layout_cap_exceeded';
    await change(book, make('Scalp'));
    expect(book.view().problem).toEqual({ kind: 'unsaved', code: 'identity.desk_layout_cap_exceeded' });
    expect(names(book)).toContain('Scalp');
    expect(a.held.value).toBeNull();
    a.held.refuse = null;
    const next = await laptop.open('a', a.io);
    expect(next.view().problem).toBeNull();
    expect(a.names()).toContain('Scalp');
  });

  it('a layout over the limit stays on this device, a later rename is still saved, and deleting a layout saves the new one', async () => {
    const a = account();
    a.held.cap = 2;
    const book = await device().open('a', a.io);
    await change(book, make('Swing'));
    await change(book, make('Range'));
    expect(a.names()).toEqual([...PRESETS, 'Swing', 'Range']);
    await change(book, make('Scalp'));
    expect(book.view().problem).toEqual({ kind: 'unsaved', code: 'identity.desk_layout_cap_exceeded' });
    await change(book, (held) => ok(renameLayout(held, named(book, 'Swing').id, 'Breakout')));
    expect(a.names()).toEqual([...PRESETS, 'Breakout', 'Range']);
    expect(book.view().problem).toEqual({ kind: 'unsaved', code: 'identity.desk_layout_cap_exceeded' });
    expect(names(book)).toEqual([...PRESETS, 'Breakout', 'Range', 'Scalp']);
    await change(book, (held) => ok(deleteLayout(held, named(book, 'Range').id)));
    expect(a.names()).toEqual([...PRESETS, 'Breakout', 'Scalp']);
    expect(book.view().problem).toBeNull();
    expect(border(book, 'Scalp')).toBe(17);
  });

  it('an account that cannot be read, or does not answer, leaves the desk on this device’s copy', async () => {
    const a = account();
    const laptop = device();
    await change(await laptop.open('a', a.io), make('Scalp'));
    a.held.down = true;
    const book = await laptop.open('a', a.io);
    expect(book.view()).toMatchObject({ waiting: false, opening: 'BTC-PERP', problem: { kind: 'unread' } });
    expect(names(book)).toContain('Scalp');
    a.held.down = false;
    book.retry();
    await settle();
    expect(book.view().problem).toBeNull();
    const never = { ...a.io, read: () => new Promise<null>(() => undefined) };
    const silent = await laptop.open('a', never);
    expect(silent.view()).toMatchObject({ waiting: false, opening: 'BTC-PERP' });
    expect(names(silent)).toContain('Scalp');
    const fresh = await device().open('a', never);
    expect(fresh.view().waiting).toBe(true);
    await vi.advanceTimersByTimeAsync(OPEN_WAIT_MS);
    expect(fresh.view().waiting).toBe(false);
  });

  it('a save whose reply was lost is made once', async () => {
    const a = account();
    const book = await device().open('a', a.io);
    a.held.loseReply = true;
    await change(book, make('Scalp'));
    expect(book.view().problem).toBeNull();
    await change(book, (held) => ok(renameLayout(held, held.active, 'Swing')));
    expect(a.names()).toEqual([...PRESETS, 'Swing']);
  });

  it("the spot desk's saved layouts are unchanged", async () => {
    const spot = saveAs(
      EMPTY_DESK_LAYOUTS,
      { name: 'Scalp', symbol: 'BTC/USDT', interval: '15m', desk: presetLayout('advanced') },
      new Date(),
    );
    const a = account(spot);
    await change(await device().open('a', a.io), make('Scalp'));
    const { perps, ...rest } = a.held.value!;
    expect(rest).toEqual(spot);
    expect(perps?.layouts.map((one) => one.name)).toContain('Scalp');
  });

  // Catches: two guest tabs allocate the same layout id and overwrite each other. Each snapshot is valid on its own.
  it('keeps both new layouts and subsequent independent edits when guest tabs save in turn', async () => {
    const laptop = device();
    const a = await laptop.open(null, null);
    const b = await laptop.open(null, null);
    await change(a, (held) => showing(make('Analysis')(held), on('ETH-PERP')));
    await change(b, make('Monitor'));
    expect(activeLayout(shown(b)!).name).toBe('Monitor');
    const reopened = await laptop.open(null, null);
    expect(names(reopened)).toEqual([...PRESETS, 'Analysis', 'Monitor']);
    const analysis = await laptop.open(null, null, 'perps', named(reopened, 'Analysis').id);
    expect(analysis.view().opening).toBe('ETH-PERP');
    expect(activeLayout(shown(analysis)!).name).toBe('Analysis');
    await change(a, moveIn('Analysis', 16));
    await change(b, moveIn('Monitor', 15));
    const both = await laptop.open(null, null);
    expect(border(both, 'Analysis')).toBe(16);
    expect(border(both, 'Monitor')).toBe(15);
    expect(activeLayout(shown(both)!).name).toBe('Monitor');
  });

  // Catches: a stale edit can silently undo another tab's deletion even though both saves pass validation.
  it('leaves a removed guest layout deleted, and offers it back in the tab still editing it', async () => {
    const laptop = device();
    const a = await laptop.open(null, null);
    await change(a, make('Monitor'));
    const b = await laptop.open(null, null);
    await change(a, (held) => ok(deleteLayout(held, held.active)));
    await change(b, moveIn('Monitor', 15));
    expect(b.view().notice).toMatchObject({ kind: 'deleted-elsewhere', name: 'Monitor' });
    expect(names(await laptop.open(null, null))).toEqual(PRESETS);
    b.bringBack((b.view().notice as { id: string }).id);
    expect(border(b, 'Monitor')).toBe(15);
    expect(border(await laptop.open(null, null), 'Monitor')).toBe(15);
  });

  // Catches: opening a second saved layout in another tab silently overwrote its market with the first tab's selection.
  it('opens a signed-in tab on the requested layout and its market even on a fresh device', async () => {
    const a = account();
    const source = await device().open('a', a.io);
    await change(source, (held) => showing(make('Scalp')(held), on('SOL-PERP')));
    const target = named(source, 'Scalp').id;
    await change(source, (held) => showing(make('Slow')(held), on('ETH-PERP')));
    const laptop = device();
    const second = await laptop.open('a', a.io, 'perps', target);
    expect(second.view()).toMatchObject({ layouts: { active: target }, opening: 'SOL-PERP' });
    second.stop();
    const fallback = await laptop.open('a', a.io, 'perps', 'missing');
    expect(fallback.view()).toMatchObject({ layouts: { active: target }, opening: 'SOL-PERP' });
    expect((await device().open('a', a.io)).view().opening).toBe('SOL-PERP');
    expect(source.view().opening).toBeNull();
    expect(leftOn(shown(source)!)).toBe('ETH-PERP');
  });

  it('signed out, layouts stay on this device, on the market they were left on', async () => {
    const laptop = device();
    const book = await laptop.open(null, null);
    expect(book.view()).toMatchObject({ layouts: null, waiting: false, opening: null });
    await change(book, (held) => showing(make('Scalp')(held), on('SOL-PERP')));
    const again = await laptop.open(null, null);
    expect(names(again)).toContain('Scalp');
    expect(leftOn(shown(again)!)).toBe('SOL-PERP');
    expect(again.view().opening).toBe('SOL-PERP');
  });
});

describe('a table arranged in a layout’s panel', () => {
  const VIEW = { order: ['mark', 'size'], hide: ['margin'], sort: ['side', '-mark'], filter: { side: { has: 'long' } } };
  const arrange = (table: string, view: DeskPanelSetting) => (held: PerpLayouts) => {
    const desk = activeLayout(held).desk;
    const panel = desk.panels.find((one) => one.type === 'positions')!;
    const kept = panel.settings.tables;
    const tables = kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {};
    return withDesk(held, withSettings(desk, panel.id, { tables: { ...tables, [table]: view } }));
  };
  const tableIn = (desk: DeskWorkspaceV2, table: string) =>
    (desk.panels.find((one) => one.type === 'positions')!.settings.tables as Record<string, unknown> | undefined)?.[table];
  const viewIn = (book: LayoutsBook, table: string) => tableIn(activeLayout(shown(book)!).desk, table);

  it('opens arranged on a second device: its columns, their order, two sort keys and a filter', async () => {
    const a = account();
    await change(await device().open('a', a.io), arrange('positions', VIEW));
    expect(viewIn(await device().open('a', a.io), 'positions')).toEqual(VIEW);
  });

  it('signed out, stays on this device and reaches no account', async () => {
    const a = account();
    const laptop = device();
    await change(await laptop.open(null, null), arrange('positions', VIEW));
    expect(viewIn(await laptop.open(null, null), 'positions')).toEqual(VIEW);
    expect(a.held.writes).toBe(0);
  });

  it('a preset whose only change is a table joins the account at the first sign-in, not dropped as untouched', async () => {
    const a = account();
    await change(await device().open('a', a.io), make('Scalp'));
    const laptop = device();
    laptop.kept.set(LAYOUTS_KEY, JSON.stringify(arrange('positions', VIEW)(first())));
    const book = await laptop.open('a', a.io);
    const trades = shown(book)!.layouts.filter((one) => one.desk.preset === 'trade');
    const kept = trades.map((one) => tableIn(one.desk, 'positions'));
    expect(kept).toContainEqual(VIEW);
  });
});

type Grids = Record<string, { x: number; y: number; w: number; h: number }>;
const KEPT_TRADES: [string, Grids][] = [
  [
    'before issue 13097',
    {
      account: { x: 0, y: 0, w: 6, h: 10 },
      markets: { x: 0, y: 10, w: 6, h: 14 },
      chart: { x: 6, y: 0, w: 12, h: 24 },
      orders: { x: 18, y: 0, w: 6, h: 11 },
      positions: { x: 18, y: 11, w: 6, h: 13 },
      order: { x: 18, y: 24, w: 6, h: 24 },
    },
  ],
  [
    'as issue 13097 shipped it',
    {
      account: { x: 0, y: 0, w: 6, h: 10 },
      markets: { x: 0, y: 10, w: 6, h: 14 },
      chart: { x: 6, y: 0, w: 12, h: 14 },
      positions: { x: 6, y: 14, w: 12, h: 10 },
      order: { x: 18, y: 0, w: 6, h: 18 },
      orders: { x: 18, y: 18, w: 6, h: 6 },
    },
  ],
];

describe.each(KEPT_TRADES)('a Trade the account kept %s', (_when, BEFORE) => {
  it("opens in Trade's arrangement now, the redesign's S01, with nothing written; one arranged since stays", async () => {
    const savedAt = '2026-12-01T00:00:00.000Z';
    const shipped = first().layouts.map(({ id, name, desk }) => ({
      id,
      name,
      savedAt,
      desk: id === 'trade' ? { ...desk, panels: desk.panels.map((p) => ({ ...p, grid: BEFORE[p.id]! })) } : desk,
    }));
    const theirs = { ...shipped[0]!, id: 'mine', name: 'Mine', desk: moveBorder(shipped[0]!.desk, '', 17) };
    const a = account(deskLayoutsValueSchema.parse({ ...EMPTY_DESK_LAYOUTS, perps: { layouts: [...shipped, theirs], active: 'trade' } }));
    const book = await device().open('a', a.io);
    const trade = named(book, 'Trade').desk;
    for (const one of trade.panels) expect(one.grid, one.id).toEqual(first().layouts[0]!.desk.panels.find((p) => p.id === one.id)!.grid);
    expect(trade.panels.find((p) => p.id === 'chart')!.grid).toEqual({ x: 6, y: 0, w: 12, h: 24 });
    expect(named(book, 'Mine').desk).toEqual(theirs.desk);
    expect(named(book, 'Mine').desk.panels.find((p) => p.id === 'orders')!.grid).toMatchObject({ x: 17, y: BEFORE.orders!.y });
    expect(a.held.writes).toBe(0);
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

describe("the venue Spot desk's layouts: a list of their own (#12916)", () => {
  const spotFirst = (): PerpLayouts => {
    const all = first();
    return { layouts: all.layouts.filter((one) => DESK_SPOT_PRESET_IDS.some((id) => id === one.desk.preset)), active: all.active };
  };
  const SPOT_PRESETS = spotFirst().layouts.map((one) => one.name);
  const changeSpot = async (book: LayoutsBook, update: (held: PerpLayouts) => PerpLayouts) => {
    book.change(update, book.firstOf(spotFirst()));
    await settle();
  };

  it('a save on the Spot desk leaves the Futures list byte for byte as it was, and the reverse', async () => {
    const a = account();
    const laptop = device();
    await change(await laptop.open('a', a.io), make('Scalp'));
    const perps = JSON.stringify(a.held.value!.perps);
    expect(a.held.value!.spot).toBeUndefined();

    const spot = await laptop.open('a', a.io, 'spot');
    expect(shown(spot)).toBeNull();
    await changeSpot(spot, make('Range'));
    expect(JSON.stringify(a.held.value!.perps)).toBe(perps);
    expect(a.held.value!.spot!.layouts.map((one) => one.name)).toEqual([...SPOT_PRESETS, 'Range']);
    expect(names(spot)).toEqual([...SPOT_PRESETS, 'Range']);

    const spotList = JSON.stringify(a.held.value!.spot);
    const futures = await laptop.open('a', a.io);
    expect(names(futures)).toEqual([...PRESETS, 'Scalp']);
    await change(futures, make('Swing'));
    expect(JSON.stringify(a.held.value!.spot)).toBe(spotList);
    expect(a.names()).toEqual([...PRESETS, 'Scalp', 'Swing']);
    expect(names(await laptop.open('a', a.io, 'spot'))).toEqual([...SPOT_PRESETS, 'Range']);
    expect(names(await laptop.open('a', a.io))).toEqual([...PRESETS, 'Scalp', 'Swing']);
  });

  it('each desk keeps its own copy on this device, under its own key, signed in or out', async () => {
    const a = account();
    const laptop = device();
    await changeSpot(await laptop.open(null, null, 'spot'), make('Range'));
    expect(laptop.kept.has(LAYOUTS_KEY)).toBe(false);
    expect(JSON.parse(laptop.kept.get(SPOT_LAYOUTS_KEY)!).layouts.map((one: { name: string }) => one.name)).toEqual([
      ...SPOT_PRESETS,
      'Range',
    ]);
    expect(shown(await laptop.open(null, null))).toBeNull();

    const spot = await laptop.open('a', a.io, 'spot');
    expect(names(spot)).toEqual([...SPOT_PRESETS, 'Range']);
    expect(a.held.value!.perps).toBeUndefined();
    expect(laptop.kept.has(`${SPOT_LAYOUTS_KEY}:a`)).toBe(true);
    expect(laptop.kept.has(`${SPOT_LAYOUTS_KEY}.joined`)).toBe(true);
    expect([`${LAYOUTS_KEY}:a`, `${LAYOUTS_KEY}.joined`].some((key) => laptop.kept.has(key))).toBe(false);
  });

  it('an older service that refuses the Spot list shows the save as unsaved, keeps it on this device, and sends it on the next good write', async () => {
    const a = account();
    const laptop = device();
    const spot = await laptop.open('a', a.io, 'spot');
    a.held.refuse = 'identity.preferences_value_invalid';
    await changeSpot(spot, make('Range'));
    expect(spot.view().problem).toEqual({ kind: 'unsaved', code: 'identity.preferences_value_invalid' });
    expect(names(spot)).toEqual([...SPOT_PRESETS, 'Range']);
    expect(a.held.value).toBeNull();
    expect(names(await laptop.open('a', a.io, 'spot'))).toEqual([...SPOT_PRESETS, 'Range']);
    a.held.refuse = null;
    const next = await laptop.open('a', a.io, 'spot');
    expect(next.view().problem).toBeNull();
    expect(a.held.value!.spot!.layouts.map((one) => one.name)).toEqual([...SPOT_PRESETS, 'Range']);
    expect(a.held.value!.perps).toBeUndefined();
  });

  it("a Spot layout over the limit is counted against it, and the Spot desk's presets are not", async () => {
    const a = account();
    a.held.cap = 1;
    const spot = await device().open('a', a.io, 'spot');
    await changeSpot(spot, make('Range'));
    expect(deskLayoutCount(a.held.value!)).toBe(1);
    await changeSpot(spot, make('Scalp'));
    expect(spot.view().problem).toEqual({ kind: 'unsaved', code: 'identity.desk_layout_cap_exceeded' });
    expect(a.held.value!.spot!.layouts.map((one) => one.name)).toEqual([...SPOT_PRESETS, 'Range']);
  });
});
