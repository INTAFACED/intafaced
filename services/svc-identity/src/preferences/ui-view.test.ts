import { describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import type { Context } from '@intafaced/contracts';
import { getPreferences } from './preferences.js';
import { parseUiView } from './ui-view.js';

const context = { principal: { userId: 'U-1' }, service: null } as Context;
/** Anything that reaches the database fails the test: these paths must refuse first. */
const noDatabase = new Proxy(() => undefined, {
  apply() {
    throw new Error('the database was reached');
  },
}) as unknown as Sql;

describe('ui.view value', () => {
  it('keeps a full record and an empty one as they are', () => {
    const full = { layoutMode: 'simple', hideBalances: true, displayCurrency: 'BTC', theme: 'system', activeProfile: 'business:acme-1' };
    expect(parseUiView(full)).toEqual(full);
    expect(parseUiView({})).toEqual({});
  });

  it('keeps the desk’s single keys switch (intafaced#13361) and refuses a wrong type', () => {
    expect(parseUiView({ deskKeys: false })).toEqual({ deskKeys: false });
    expect(parseUiView({ deskKeys: true })).toEqual({ deskKeys: true });
    expect(() => parseUiView({ deskKeys: 'off' })).toThrow('identity.preferences_value_invalid');
  });

  it('refuses an unknown field, a value outside its list, a bad profile and a non-object', () => {
    for (const bad of [
      { layoutMode: 'expert' },
      { theme: 'sepia' },
      { displayCurrency: 'JPY' },
      { hideBalances: 'yes' },
      { activeProfile: 'business:' },
      { activeProfile: 'admin' },
      { balance: '1.00' },
      'simple',
      null,
    ]) {
      expect(() => parseUiView(bad)).toThrow('identity.preferences_value_invalid');
    }
  });
});

describe('preference namespaces', () => {
  it('refuses a namespace nobody registered, including inherited object keys', async () => {
    for (const namespace of ['ui.views', 'constructor', '__proto__', 'toString']) {
      await expect(getPreferences(noDatabase, context, namespace)).rejects.toMatchObject({
        code: 'identity.preferences_namespace_unknown',
      });
    }
  });
});
