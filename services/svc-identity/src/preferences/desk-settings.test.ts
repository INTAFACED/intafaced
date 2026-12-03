import { describe, expect, it } from 'vitest';
import { DESK_MARKET_KINDS, deskSettingsPreferenceSchema } from '@intafaced/contracts/desk-settings-preferences';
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

describe('trade.desk.settings at the door', () => {
  it('is a namespace the door stores', () => {
    expect(PREFERENCE_NAMESPACES).toContain(DESK_SETTINGS_NAMESPACE);
  });
});
