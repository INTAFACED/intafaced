import { describe, expect, it } from 'vitest';
import { DESK_MARKET_KINDS, deskSettingsPreferenceSchema, deskSettingsValueSchema } from '@intafaced/contracts/desk-settings-preferences';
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
const key = (code: string, shift = false, alt = false) => ({ code, shift, alt });
/** The most charts whose own settings one record keeps. */
const CHARTS_KEPT = 64;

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
  keys: { off: true, bound: { buyMarket: key('KeyJ'), sellLimit: null, newLayout: key('KeyM', true, true) } },
};

/** The door keeps the value as it was sent, field for field. */
const keeps = (value: unknown) =>
  expect(deskSettingsValueSchema.safeParse(JSON.parse(JSON.stringify(value)))).toEqual({ success: true, data: value });
const refuses = (value: unknown) => expect(() => parseDeskSettings(value)).toThrow('identity.preferences_value_invalid');

describe("trade.desk.settings: each chart's own settings, favourite intervals and keys", () => {
  it('accepts and returns them as they are, through the door and through the record', () => {
    keeps(own);
    expect(parseDeskSettings(JSON.parse(JSON.stringify(own)))).toEqual(own);
    const preference = { namespace: DESK_SETTINGS_NAMESPACE, version: 4, value: own };
    expect(IDENTITY_PREFERENCES_GET.output.safeParse(preference)).toEqual({ success: true, data: preference });
    const stored = { ...preference, outcome: 'stored' };
    expect(IDENTITY_PREFERENCES_SET.output.safeParse(stored)).toEqual({ success: true, data: stored });
  });

  it('reads a record saved before them unchanged', () => {
    const before = {
      ...full,
      chart: { ...full.chart, studies: studies('rsi-1'), compare: { 'BTC-PERP': ['ETH-PERP'] }, drawings: { 'BTC-PERP': doc('d1') } },
    };
    keeps(before);
    const preference = { namespace: DESK_SETTINGS_NAMESPACE, version: 2, value: before };
    expect(IDENTITY_PREFERENCES_GET.output.safeParse(preference)).toEqual({ success: true, data: preference });
  });

  it("keeps up to 64 charts' own settings, and refuses one that breaks the shared rules", () => {
    const panels = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, n) => [`chart-${n}`, {}]));
    keeps({ chart: { panels: panels(CHARTS_KEPT) } });
    refuses({ chart: { panels: panels(CHARTS_KEPT + 1) } });
    const panel = own.chart.panels['chart-mabc123'];
    for (const bad of [
      { 'Chart A': panel },
      { '-chart': panel },
      { ['c'.repeat(65)]: panel },
      { chart: { ...panel, interval: '1h' } },
      { chart: { compare: { 'BTC-PERP': ['BTC-PERP'] } } },
      { chart: { compare: { 'BTC-PERP': ['ETH-PERP', 'ETH-PERP'] } } },
      { chart: { studies: { ...studies('x'), studies: [...studies('x').studies, ...studies('x').studies] } } },
      { chart: { drawings: { 'BTC-PERP': { ...doc('a'), drawings: [...doc('a').drawings, ...doc('a').drawings] } } } },
    ]) {
      refuses({ chart: { panels: bad } });
    }
  });

  it('keeps favourite intervals in order, and refuses one twice, one the chart lacks, or anything but a list', () => {
    keeps({ chart: { intervalFavourites: ['1d', '5m'] } });
    keeps({ chart: { intervalFavourites: [] } });
    for (const intervalFavourites of [['1h', '1h'], ['2d'], '1h', [1]]) refuses({ chart: { intervalFavourites } });
  });

  it('keeps a key each action may take, and refuses a key the browser or the desk keeps, Alt on a single key, or a layout key without Alt', () => {
    for (const [action, bound] of [
      ['buyMarket', key('Digit1')],
      ['settings', key('Period', true)],
      ['previousLayout', key('ArrowUp', false, true)],
      ['newLayout', key('Digit9', false, true)],
      ['nextLayout', key('PageDown', true, true)],
    ] as const) {
      keeps({ keys: { bound: { [action]: bound } } });
    }
    for (const [action, bound] of [
      ['buyMarket', key('Tab')],
      ['buyMarket', key('Enter')],
      ['buyMarket', key('Space')],
      ['buyMarket', key('Escape')],
      ['buyMarket', key('Backspace')],
      ['buyMarket', key('Delete')],
      ['buyMarket', key('Slash')],
      ['buyMarket', key('Slash', true)],
      ['flatten', key('Minus')],
      ['flatten', key('Equal', true)],
      ['settings', key('F1')],
      ['settings', key('ShiftLeft')],
      ['settings', key('ArrowLeft')],
      ['focusSize', key('Home')],
      ['sellMarket', key('KeyX', false, true)],
      ['nextLayout', key('KeyX')],
      ['newLayout', key('Digit3', false, true)],
      ['newLayout', key('KeyD', false, true)],
      ['newLayout', key('KeyE', false, true)],
      ['newLayout', key('KeyF', false, true)],
    ] as const) {
      refuses({ keys: { bound: { [action]: bound } } });
    }
  });

  it('refuses a key another action holds, its default included, and never swaps: the holder is cleared first', () => {
    refuses({ keys: { bound: { buyMarket: key('KeyS') } } });
    refuses({ keys: { bound: { buyMarket: key('KeyJ'), flatten: key('KeyJ') } } });
    refuses({ keys: { off: true, bound: { buyMarket: key('KeyS') } } });
    keeps({ keys: { off: true, bound: { sellMarket: null, buyMarket: key('KeyS') } } });
  });

  it('refuses a key with Ctrl or ⌘, an action the desk lacks, or an unknown field', () => {
    for (const keys of [
      { bound: { buyMarket: { ...key('KeyJ'), ctrl: true } } },
      { bound: { buyMarket: { ...key('KeyJ'), meta: true } } },
      { bound: { buyMarket: { code: 'KeyJ', shift: false } } },
      { bound: { jumpLayout: key('Digit1', false, true) } },
      { bound: { shortcuts: key('Slash') } },
      { off: 'yes' },
      { on: true },
    ]) {
      refuses({ keys });
    }
  });
});

describe('trade.desk.settings at the door', () => {
  it('is a namespace the door stores', () => {
    expect(PREFERENCE_NAMESPACES).toContain(DESK_SETTINGS_NAMESPACE);
  });
});
