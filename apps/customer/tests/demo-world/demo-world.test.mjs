import { describe, expect, it } from 'vitest';
import { DEMO_NOW, demoAnswer } from './index.mjs';
// The page's record store is reached through the module, so the namespace test below loads and fails by its own
// assertion on a demo world with no store.
import * as demoWorld from './index.mjs';

describe("the demo world's account records (#13975)", () => {
  const getHref = (namespace) =>
    `http://x/api/identity/trpc/preferences.get?${new URLSearchParams({ input: JSON.stringify({ namespace }) })}`;
  const setHref = 'http://x/api/identity/trpc/preferences.set';
  const write = (store, input) =>
    demoAnswer(setHref, 'POST', JSON.stringify({ clientRequestId: `demo:${input.namespace}:${input.ifVersion}`, ...input }), {
      signedIn: true,
      now: DEMO_NOW,
      preferences: store,
    });
  const readWith = (store, namespace) => demoAnswer(getHref(namespace), 'GET', null, { signedIn: true, now: DEMO_NOW, preferences: store });

  it("answers a record for the namespace asked, never another record the recording's tester read", () => {
    for (const namespace of ['trade.desk.layouts', 'trade.desk.settings', 'trade.watchlists', 'charts.templates', 'ui.view']) {
      const answer = demoAnswer(getHref(namespace), 'GET', null, { signedIn: true, now: DEMO_NOW });
      expect(answer?.status).toBe(200);
      expect(answer.json.result.data.namespace).toBe(namespace);
    }
    // Unrecorded, the record is a fresh account's: nothing stored.
    expect(demoAnswer(getHref('trade.desk.layouts'), 'GET', null, { signedIn: true, now: DEMO_NOW }).json.result.data).toEqual({
      namespace: 'trade.desk.layouts',
      version: 0,
      value: null,
    });
  });

  it("keeps a page's own write and reads it back, and refuses a write against a version that moved on", () => {
    const store = demoWorld.demoPreferences();
    const value = { active: 'TEST', layouts: [] };
    const stored = write(store, { namespace: 'trade.desk.layouts', value, ifVersion: 0 });
    expect(stored).toEqual({
      status: 200,
      json: { result: { data: { namespace: 'trade.desk.layouts', version: 1, value, outcome: 'stored' } } },
    });
    expect(readWith(store, 'trade.desk.layouts').json.result.data).toEqual({ namespace: 'trade.desk.layouts', version: 1, value });
    // Another namespace is untouched, and another page's store holds nothing of this one's.
    expect(readWith(store, 'trade.desk.settings').json.result.data).toEqual({ namespace: 'trade.desk.settings', version: 0, value: null });
    expect(readWith(demoWorld.demoPreferences(), 'trade.desk.layouts').json.result.data.version).toBe(0);
    // A stale write is the service's conflict, and the record keeps the page's write.
    const stale = write(store, {
      namespace: 'trade.desk.layouts',
      value: { active: 'other', layouts: [] },
      ifVersion: 0,
      clientRequestId: 'demo:stale',
    });
    expect(stale.status).toBe(409);
    expect(stale.json.error.data.code).toBe('CONFLICT');
    expect(stale.json.error.message).toBe('preferences.version_conflict');
    expect(readWith(store, 'trade.desk.layouts').json.result.data.value).toEqual(value);
    // The same request sent again answers as it did, with no second write.
    expect(write(store, { namespace: 'trade.desk.layouts', value, ifVersion: 0 }).json.result.data.version).toBe(1);
    expect(write(store, { namespace: 'trade.desk.layouts', value: null, ifVersion: 1 }).json.result.data.version).toBe(2);
  });

  it('refuses a write with no page store, and a malformed record call', () => {
    expect(
      demoAnswer(setHref, 'POST', JSON.stringify({ namespace: 'ui.view', value: null, ifVersion: 0 }), { signedIn: true, now: DEMO_NOW }),
    ).toBeNull();
    const store = demoWorld.demoPreferences();
    expect(demoAnswer(setHref, 'POST', '{', { signedIn: true, now: DEMO_NOW, preferences: store })).toBeNull();
    expect(
      demoAnswer(setHref, 'POST', JSON.stringify({ namespace: 'ui.view', value: null }), {
        signedIn: true,
        now: DEMO_NOW,
        preferences: store,
      }),
    ).toBeNull();
    expect(
      demoAnswer('http://x/api/identity/trpc/preferences.get', 'GET', null, { signedIn: true, now: DEMO_NOW, preferences: store }),
    ).toBeNull();
  });
});
