import { describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import type { Context } from '@intafaced/contracts';
import { DESK_MARKET_KINDS, deskSettingsPreferenceSchema } from '@intafaced/contracts/desk-settings-preferences';
import { getPreferences, setPreferences, PREFERENCE_NAMESPACES } from './preferences.js';
import { DESK_SETTINGS_NAMESPACE, parseDeskSettings } from './desk-settings.js';

const context = { principal: { userId: 'U-1' }, service: null } as Context;
/** Anything that reaches the database fails the test: these paths must refuse first. */
const noDatabase = new Proxy(() => undefined, {
  apply() {
    throw new Error('the database was reached');
  },
}) as unknown as Sql;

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

  it('refuses an unknown field at every level', () => {
    for (const bad of [
      { theme: 'dark' },
      { orders: { option: { timeInForce: 'GTC' } } },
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
  it('is a namespace the door stores and reads', async () => {
    expect(PREFERENCE_NAMESPACES).toContain(DESK_SETTINGS_NAMESPACE);
    const sql = (() => Promise.resolve([])) as unknown as Sql;
    await expect(getPreferences(sql, context, DESK_SETTINGS_NAMESPACE)).resolves.toEqual({
      namespace: DESK_SETTINGS_NAMESPACE,
      version: 0,
      value: null,
    });
  });

  it('checks a write before it touches the database', async () => {
    const input = { namespace: DESK_SETTINGS_NAMESPACE, ifVersion: 0, clientRequestId: 'desk-settings:u-1:0' };
    for (const value of [{ orders: { perpetual: { timeInForce: 'FOK' } } }, { chart: { showName: 'no' } }, { extra: true }]) {
      await expect(setPreferences(noDatabase, context, { ...input, value })).rejects.toMatchObject({
        code: 'identity.preferences_value_invalid',
      });
    }
  });
});
