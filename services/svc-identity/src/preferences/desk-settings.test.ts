import { describe, expect, it } from 'vitest';
import {
  DESK_CHART_PANELS_MAX,
  DESK_KEY_ACTIONS,
  DESK_KEY_DEFAULTS,
  DESK_MARKET_KINDS,
  boundKey,
  deskKeyHolder,
  deskKeyRefusal,
  deskSettingsPreferenceSchema,
} from '@intafaced/contracts/desk-settings-preferences';
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';
import { PREFERENCE_NAMESPACES } from './preferences.js';
import { DESK_SETTINGS_NAMESPACE, parseDeskSettings } from './desk-settings.js';

const full = {
  orders: {
    perpetual: { timeInForce: 'ALO', sizeUnit: 'contracts' },
    spot: { timeInForce: 'IOC', sizeUnit: 'base' },
  },
  chart: {
    showName: false,
    showTime: true,
    showChange: false,
    priceScale: true,
    timeScale: false,
    logScale: true,
    gridLines: false,
    orderButton: false,
    alertLevels: true,
    interval: '4h',
    mode: 'line',
  },
};

describe('trade.desk.settings value', () => {
  it("keeps the perp desk chart's comparisons and drawings per market", () => {
    const chart = {
      compare: { 'BTC-PERP': ['ETH-PERP', 'SOL-PERP'] },
      drawings: {
        'BTC-PERP': {
          version: 1,
          drawings: [
            {
              id: 'd1',
              kind: 'trend',
              points: [
                { time: 1764576000, price: '60000.5' },
                { time: 1764579600, price: '60120' },
              ],
              tone: 'accent',
              locked: false,
              hidden: false,
              groupId: 'g1',
            },
          ],
          groups: [{ id: 'g1', name: 'Range', hidden: false }],
          hiddenAll: false,
        },
      },
    };
    expect(parseDeskSettings({ chart })).toEqual({ chart });
    for (const bad of [
      { chart: { compare: { 'BTC-PERP': ['BTC-PERP'] } } },
      { chart: { compare: { 'BTC-PERP': ['ETH-PERP', 'ETH-PERP'] } } },
      { chart: { compare: { 'not a symbol!': ['ETH-PERP'] } } },
      { chart: { drawings: { 'BTC-PERP': { ...chart.drawings['BTC-PERP'], version: 2 } } } },
      {
        chart: {
          drawings: {
            'BTC-PERP': { ...chart.drawings['BTC-PERP'], drawings: [{ ...chart.drawings['BTC-PERP'].drawings[0], colour: 'red' }] },
          },
        },
      },
    ]) {
      expect(() => parseDeskSettings(bad)).toThrow('identity.preferences_value_invalid');
    }
  });

  it('round-trips every field, a partial record and an empty one as they are', () => {
    expect(parseDeskSettings(full)).toEqual(full);
    expect(parseDeskSettings(JSON.parse(JSON.stringify(full)))).toEqual(full);
    expect(parseDeskSettings({ orders: { perpetual: { timeInForce: 'GTC' } } })).toEqual({ orders: { perpetual: { timeInForce: 'GTC' } } });
    expect(parseDeskSettings({ chart: { interval: '1w' } })).toEqual({ chart: { interval: '1w' } });
    expect(parseDeskSettings({})).toEqual({});
    expect(deskSettingsPreferenceSchema.safeParse({ namespace: DESK_SETTINGS_NAMESPACE, version: 3, value: full }).success).toBe(true);
  });

  it('keeps order defaults for exactly the market kinds the venue trades', () => {
    expect([...DESK_MARKET_KINDS].sort()).toEqual(['perpetual', 'spot']);
    for (const kind of DESK_MARKET_KINDS) expect(parseDeskSettings({ orders: { [kind]: { sizeUnit: 'base' } } })).toBeTruthy();
  });

  it('keeps the size in dollars, the option time in force, the table sorting, the indicators and the drawing snap', () => {
    const kept = {
      orders: { perpetual: { sizeUnit: 'quote' }, option: { timeInForce: 'FOK' } },
      sorts: { positions: { columnId: 'pnl', direction: 'desc' }, 'watchlist:venue-perpetuals': { columnId: 'funding', direction: 'asc' } },
      chart: {
        drawingSnap: true,
        studies: {
          studies: [{ id: 'rsi-1', kind: 'rsi', inputs: { period: '14' }, color: 'ma-1', hiddenOn: ['1h'] }],
          remembered: { sma: { inputs: { period: '20' }, color: 'ma-2' } },
          legendAlways: true,
          panes: { onMain: [], collapsed: ['rsi-1'], sizes: { 'rsi-1': 1.5 }, maximised: null },
        },
      },
    };
    expect(parseDeskSettings(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    const study = kept.chart.studies.studies[0];
    for (const bad of [
      { orders: { option: { timeInForce: 'ALO' } } },
      { sorts: { positions: { columnId: 'pnl', direction: 'up' } } },
      { sorts: Object.fromEntries(Array.from({ length: 101 }, (_, n) => [`t${n}`, { columnId: 'pnl', direction: 'asc' }])) },
      { chart: { studies: { ...kept.chart.studies, studies: [study, study] } } },
    ]) {
      expect(() => parseDeskSettings(bad)).toThrow('identity.preferences_value_invalid');
    }
  });

  it('refuses an unknown field at every level', () => {
    for (const bad of [
      { theme: 'dark' },
      { orders: { future: { timeInForce: 'GTC' } } },
      { orders: { option: { sizeUnit: 'base' } } },
      { orders: { perpetual: { leverage: '5' } } },
      { chart: { candleColour: 'red' } },
    ]) {
      expect(() => parseDeskSettings(bad)).toThrow('identity.preferences_value_invalid');
    }
  });

  it('refuses a time in force outside the venue enum', () => {
    for (const tif of ['FOK', 'gtc', 'DAY', '']) {
      expect(() => parseDeskSettings({ orders: { perpetual: { timeInForce: tif } } })).toThrow('identity.preferences_value_invalid');
    }
  });

  it('refuses a wrong type or a value outside its list', () => {
    for (const bad of [
      { orders: { spot: { sizeUnit: 'usd' } } },
      { orders: { spot: 'base' } },
      { orders: [] },
      { chart: { logScale: 'yes' } },
      { chart: { gridLines: 1 } },
      { chart: { interval: '2d' } },
      { chart: { mode: 'heikin' } },
      'settings',
      null,
      [],
    ]) {
      expect(() => parseDeskSettings(bad)).toThrow('identity.preferences_value_invalid');
    }
  });
});

const doc = (id: string) => ({
  version: 1,
  drawings: [
    {
      id,
      kind: 'hline',
      points: [{ time: 1764576000, price: '61000' }],
      tone: 'accent',
      locked: false,
      hidden: false,
    },
  ],
  groups: [],
  hiddenAll: false,
});
const studies = (id: string) => ({
  studies: [{ id, kind: 'rsi', inputs: { period: '14' }, color: 'ma-1', hiddenOn: [] }],
  remembered: {},
  legendAlways: false,
});
const empty = { version: 1, drawings: [], groups: [], hiddenAll: false };

/** Each chart's own settings, the favourite intervals and the changed keys. */
const own = {
  chart: {
    studies: studies('rsi-shared'),
    drawings: { 'BTC-PERP': doc('shared') },
    intervalFavourites: ['15m', '1h', '1d'],
    panels: {
      'chart-mabc123': {
        studies: studies('rsi-a'),
        compare: { 'BTC-PERP': ['ETH-PERP'] },
        drawings: { 'BTC-PERP': doc('a') },
      },
      // A second chart of the same market, with nothing of its own: an empty comparison list and an empty drawing set are kept.
      'chart-2-mabc124': { compare: { 'BTC-PERP': [] }, drawings: { 'BTC-PERP': empty } },
    },
  },
  keys: {
    off: true,
    bound: { buyMarket: { code: 'KeyJ', shift: false, alt: false }, sellLimit: null, newLayout: { code: 'KeyM', shift: true, alt: true } },
  },
};

describe("trade.desk.settings: each chart's own settings, favourite intervals and keys", () => {
  it('accepts and returns them as they are, through the door and through the record', () => {
    expect(parseDeskSettings(JSON.parse(JSON.stringify(own)))).toEqual(own);
    const preference = { namespace: DESK_SETTINGS_NAMESPACE, version: 4, value: own };
    expect(IDENTITY_PREFERENCES_GET.output.parse(preference)).toEqual(preference);
    expect(IDENTITY_PREFERENCES_SET.output.parse({ ...preference, outcome: 'stored' })).toEqual({ ...preference, outcome: 'stored' });
  });

  it('reads a record saved before them unchanged', () => {
    const before = {
      ...full,
      chart: { ...full.chart, studies: studies('rsi-1'), compare: { 'BTC-PERP': ['ETH-PERP'] }, drawings: { 'BTC-PERP': doc('d1') } },
    };
    expect(parseDeskSettings(JSON.parse(JSON.stringify(before)))).toEqual(before);
    expect(IDENTITY_PREFERENCES_GET.output.parse({ namespace: DESK_SETTINGS_NAMESPACE, version: 2, value: before }).value).toEqual(before);
  });

  it("refuses a chart's own settings that break the shared rules, or too many charts", () => {
    const panel = own.chart.panels['chart-mabc123'];
    const bad = (panels: unknown) => ({ chart: { panels } });
    for (const value of [
      bad({ 'Chart A': panel }),
      bad({ '-chart': panel }),
      bad({ ['c'.repeat(65)]: panel }),
      bad({ chart: { ...panel, interval: '1h' } }),
      bad({ chart: { compare: { 'BTC-PERP': ['BTC-PERP'] } } }),
      bad({ chart: { compare: { 'BTC-PERP': ['ETH-PERP', 'ETH-PERP'] } } }),
      bad({ chart: { studies: { ...studies('x'), studies: [...studies('x').studies, ...studies('x').studies] } } }),
      bad({ chart: { drawings: { 'BTC-PERP': { ...doc('a'), drawings: [...doc('a').drawings, ...doc('a').drawings] } } } }),
      bad(Object.fromEntries(Array.from({ length: DESK_CHART_PANELS_MAX + 1 }, (_, n) => [`chart-${n}`, {}]))),
    ]) {
      expect(() => parseDeskSettings(value)).toThrow('identity.preferences_value_invalid');
    }
    expect(
      parseDeskSettings(bad(Object.fromEntries(Array.from({ length: DESK_CHART_PANELS_MAX }, (_, n) => [`chart-${n}`, {}])))),
    ).toBeTruthy();
  });

  it('refuses a favourite interval twice, one the chart lacks, or anything but a list', () => {
    for (const intervalFavourites of [['1h', '1h'], ['2d'], '1h', [1]]) {
      expect(() => parseDeskSettings({ chart: { intervalFavourites } })).toThrow('identity.preferences_value_invalid');
    }
    expect(parseDeskSettings({ chart: { intervalFavourites: [] } })).toEqual({ chart: { intervalFavourites: [] } });
  });

  it('starts every action on its key today, each one it may take and held by it alone', () => {
    expect(DESK_KEY_DEFAULTS).toEqual({
      buyMarket: { code: 'KeyB', shift: false, alt: false },
      sellMarket: { code: 'KeyS', shift: false, alt: false },
      buyLimit: { code: 'KeyB', shift: true, alt: false },
      sellLimit: { code: 'KeyS', shift: true, alt: false },
      focusSize: { code: 'KeyQ', shift: true, alt: false },
      flatten: { code: 'KeyF', shift: false, alt: false },
      settings: { code: 'Comma', shift: false, alt: false },
      previousLayout: { code: 'ArrowLeft', shift: false, alt: true },
      nextLayout: { code: 'ArrowRight', shift: false, alt: true },
      newLayout: { code: 'KeyN', shift: false, alt: true },
    });
    for (const action of DESK_KEY_ACTIONS) {
      expect(deskKeyRefusal(action, DESK_KEY_DEFAULTS[action])).toBeNull();
      expect(deskKeyHolder(undefined, action, DESK_KEY_DEFAULTS[action])).toBeNull();
      expect(boundKey(undefined, action)).toEqual(DESK_KEY_DEFAULTS[action]);
    }
    expect(boundKey(own.keys, 'buyMarket')).toEqual({ code: 'KeyJ', shift: false, alt: false });
    expect(boundKey(own.keys, 'sellLimit')).toBeNull();
    expect(parseDeskSettings({ keys: {} })).toEqual({ keys: {} });
  });

  it('refuses a key the browser or the desk keeps, Alt on a single key, and a layout key without Alt', () => {
    const key = (code: string, shift = false, alt = false) => ({ code, shift, alt });
    const refused: [(typeof DESK_KEY_ACTIONS)[number], ReturnType<typeof key>, string][] = [
      ['buyMarket', key('Tab'), 'key_kept'],
      ['buyMarket', key('Enter'), 'key_kept'],
      ['buyMarket', key('Space'), 'key_kept'],
      ['buyMarket', key('Escape'), 'key_kept'],
      ['buyMarket', key('Backspace'), 'key_kept'],
      ['buyMarket', key('Delete'), 'key_kept'],
      ['buyMarket', key('Slash'), 'key_kept'],
      ['buyMarket', key('Slash', true), 'key_kept'],
      ['flatten', key('Minus'), 'key_kept'],
      ['flatten', key('Equal', true), 'key_kept'],
      ['settings', key('F1'), 'key_kept'],
      ['settings', key('F12'), 'key_kept'],
      ['settings', key('ShiftLeft'), 'key_kept'],
      ['settings', key('ArrowLeft'), 'key_kept'],
      ['focusSize', key('Home'), 'key_kept'],
      ['focusSize', key('PageDown', true), 'key_kept'],
      ['sellMarket', key('KeyX', false, true), 'alt_refused'],
      ['nextLayout', key('KeyX'), 'alt_needed'],
      ['nextLayout', key('ArrowDown', true), 'alt_needed'],
      ['newLayout', key('Digit3', false, true), 'key_kept'],
      ['newLayout', key('KeyD', false, true), 'key_kept'],
      ['newLayout', key('KeyE', false, true), 'key_kept'],
      ['newLayout', key('KeyF', false, true), 'key_kept'],
      ['previousLayout', key('Tab', false, true), 'key_kept'],
    ];
    for (const [action, bound, why] of refused) {
      expect(deskKeyRefusal(action, bound)).toBe(why);
      expect(() => parseDeskSettings({ keys: { bound: { [action]: bound } } })).toThrow('identity.preferences_value_invalid');
    }
    for (const [action, bound] of [
      ['buyMarket', key('Digit1')],
      ['settings', key('Period', true)],
      ['previousLayout', key('ArrowUp', false, true)],
      ['newLayout', key('Digit9', false, true)],
      ['nextLayout', key('PageDown', true, true)],
    ] as const) {
      expect(deskKeyRefusal(action, bound)).toBeNull();
      expect(parseDeskSettings({ keys: { bound: { [action]: bound } } })).toEqual({ keys: { bound: { [action]: bound } } });
    }
  });

  it('refuses a key another action holds, its default included, and never swaps: the holder is cleared first', () => {
    const s = { code: 'KeyS', shift: false, alt: false };
    expect(deskKeyHolder(undefined, 'buyMarket', s)).toBe('sellMarket');
    expect(() => parseDeskSettings({ keys: { bound: { buyMarket: s } } })).toThrow('identity.preferences_value_invalid');
    const j = { code: 'KeyJ', shift: false, alt: false };
    expect(() => parseDeskSettings({ keys: { bound: { buyMarket: j, flatten: j } } })).toThrow('identity.preferences_value_invalid');
    expect(deskKeyHolder({ bound: { flatten: j } }, 'buyMarket', j)).toBe('flatten');
    // Cleared there first, the key is free; the same goes with every key off.
    const moved = { keys: { off: true, bound: { sellMarket: null, buyMarket: s } } };
    expect(deskKeyHolder(moved.keys, 'buyMarket', s)).toBeNull();
    expect(parseDeskSettings(moved)).toEqual(moved);
    expect(() => parseDeskSettings({ keys: { off: true, bound: { buyMarket: s } } })).toThrow('identity.preferences_value_invalid');
  });

  it('refuses a key with Ctrl or ⌘, an action the desk lacks, or an unknown field', () => {
    for (const keys of [
      { bound: { buyMarket: { code: 'KeyJ', shift: false, alt: false, ctrl: true } } },
      { bound: { buyMarket: { code: 'KeyJ', shift: false, alt: false, meta: true } } },
      { bound: { buyMarket: { code: 'KeyJ', shift: false } } },
      { bound: { jumpLayout: { code: 'Digit1', shift: false, alt: true } } },
      { bound: { shortcuts: { code: 'Slash', shift: false, alt: false } } },
      { off: 'yes' },
      { on: true },
    ]) {
      expect(() => parseDeskSettings({ keys })).toThrow('identity.preferences_value_invalid');
    }
  });
});

describe('trade.desk.settings at the door', () => {
  it('is a namespace the door stores', () => {
    expect(PREFERENCE_NAMESPACES).toContain(DESK_SETTINGS_NAMESPACE);
  });
});
