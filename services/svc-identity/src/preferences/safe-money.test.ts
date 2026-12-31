import { describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import type { Context } from '@intafaced/contracts';
import {
  EMPTY_SAFE_MONEY_PREFERENCE,
  SAFE_MONEY_NAMESPACE,
  safeMoneyRequestId,
  type SafeMoneyPreferenceValue,
} from '@intafaced/contracts/safe-money-preferences';
import { SETUP_NAMESPACES, SETUP_RECORD_MAX, setupRequestId, type SetupValue } from '@intafaced/contracts/setup-preferences';
import { createPreferencesRouter } from './preferences-router.js';

const NOW = Date.UTC(2026, 11, 26, 10, 0, 0);
const DAY_MS = 86_400_000;
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';

/** Minimal in-memory SQL double supporting the exact parameterized queries in `preferences.ts` + `preferences-router.ts`. */
function createMemoryPreferencesSql(there: readonly [string, { version: number; value: unknown }][] = []): Sql {
  const rows = new Map(there);
  const receipts = new Map<string, { fingerprint: string; result: unknown }>();

  const exec = async (strings: TemplateStringsArray, ...params: unknown[]): Promise<unknown[]> => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim();
    if (text.startsWith('DELETE FROM user_preference_receipts')) return [];
    if (text.startsWith('SELECT fingerprint, result FROM user_preference_receipts')) {
      const [userId, clientRequestId] = params as [string, string];
      const rec = receipts.get(`${userId}:${clientRequestId}`);
      return rec ? [rec] : [];
    }
    if (text.startsWith('SELECT version::text AS version, value FROM user_preferences')) {
      const [userId, namespace] = params as [string, string];
      const row = rows.get(`${userId}:${namespace}`);
      return row ? [{ version: String(row.version), value: structuredClone(row.value) }] : [];
    }
    if (text.startsWith('INSERT INTO user_preferences')) {
      const [userId, namespace, jsonVal] = params as [string, string, { __json: unknown }];
      const key = `${userId}:${namespace}`;
      if (rows.has(key)) return [];
      rows.set(key, { version: 1, value: structuredClone(jsonVal.__json) });
      return [{ version: '1' }];
    }
    if (text.startsWith('UPDATE user_preferences')) {
      const [jsonVal, nextVersion, userId, namespace, currentVersion] = params as [{ __json: unknown }, number, string, string, number];
      const key = `${userId}:${namespace}`;
      const existing = rows.get(key);
      if (!existing || existing.version !== currentVersion) return [];
      rows.set(key, { version: nextVersion, value: structuredClone(jsonVal.__json) });
      return [{ version: String(nextVersion) }];
    }
    if (text.startsWith('INSERT INTO user_preference_receipts')) {
      const [userId, clientRequestId, fingerprint, jsonRes] = params as [string, string, string, { __json: unknown }];
      const key = `${userId}:${clientRequestId}`;
      if (receipts.has(key)) return [];
      receipts.set(key, { fingerprint, result: structuredClone(jsonRes.__json) });
      return [{ client_request_id: clientRequestId }];
    }
    throw new Error(`Unexpected SQL in test: ${text}`);
  };

  const tag = Object.assign((strings: TemplateStringsArray, ...params: unknown[]) => exec(strings, ...params), {
    json: (v: unknown) => ({ __json: v }),
    begin: async (...args: unknown[]) => {
      const fn = (typeof args[0] === 'function' ? args[0] : args[1]) as (tx: Sql) => Promise<unknown>;
      return fn(sqlHandle);
    },
  });
  const sqlHandle: Sql = Object.assign(tag, {}) as never;
  return sqlHandle;
}

function personContext(userId: string, scopes: readonly string[] = ['identity:read', 'identity:write']): Context {
  return {
    requestId: 'req-unit',
    region: 'DE',
    service: null,
    principal: { userId, sessionId: 'sess-1', kycTier: 0, scopes: [...scopes] as never, region: 'DE' } as never,
  };
}

function serviceContext(service: Context['service']): Context {
  return { requestId: 'req-s2s', region: 'DE', service, principal: null };
}

describe('svc-identity money.safe router isolation & authorization (always runs)', () => {
  it('enforces two-person isolation, rejects cross-user reads/writes, and restricts safeMoneyFor to svc-trade & svc-notify', async () => {
    const router = createPreferencesRouter(createMemoryPreferencesSql());
    const alice = router.createCaller(personContext(ALICE));
    const bob = router.createCaller(personContext(BOB));

    const aliceVal: SafeMoneyPreferenceValue = {
      ...EMPTY_SAFE_MONEY_PREFERENCE,
      target: '8000',
      targetUpdatedAt: NOW,
      bills: [{ id: 'bill:rent', name: 'Rent', amount: '2000', dueAt: NOW + 4 * DAY_MS, updatedAt: NOW }],
      silence: { ignored: { 'start:safe-shortfall': 3 } },
      dayOffered: true,
    };

    const saved = await alice.preferences.set({
      namespace: SAFE_MONEY_NAMESPACE,
      value: aliceVal,
      ifVersion: 0,
      clientRequestId: safeMoneyRequestId(ALICE, 0, aliceVal),
    });
    expect(saved.version).toBe(1);

    // Bob cannot see Alice's data
    expect(await bob.preferences.get({ namespace: SAFE_MONEY_NAMESPACE })).toEqual({
      namespace: SAFE_MONEY_NAMESPACE,
      version: 0,
      value: null,
    });

    // Bob writes his own $500; Alice's $8,000 is untouched
    const bobVal: SafeMoneyPreferenceValue = { ...EMPTY_SAFE_MONEY_PREFERENCE, target: '500', targetUpdatedAt: NOW + 10 };
    await bob.preferences.set({
      namespace: SAFE_MONEY_NAMESPACE,
      value: bobVal,
      ifVersion: 0,
      clientRequestId: safeMoneyRequestId(BOB, 0, bobVal),
    });
    expect((await alice.preferences.get({ namespace: SAFE_MONEY_NAMESPACE })).value).toEqual(aliceVal);

    // Bob cannot call preferences.safeMoneyFor for Alice
    await expect(bob.preferences.safeMoneyFor({ userId: ALICE })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    // Anonymous caller cannot call preferences.get / set / safeMoneyFor
    const anon = router.createCaller({ requestId: 'r', region: 'DE', service: null, principal: null });
    await expect(anon.preferences.get({ namespace: SAFE_MONEY_NAMESPACE })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(anon.preferences.safeMoneyFor({ userId: ALICE })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    // Unlisted services cannot call preferences.safeMoneyFor; services cannot call preferences.get/set
    await expect(router.createCaller(serviceContext('svc-ops')).preferences.safeMoneyFor({ userId: ALICE })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      router.createCaller(serviceContext('svc-trade')).preferences.get({ namespace: SAFE_MONEY_NAMESPACE }),
    ).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });

    // svc-trade and svc-notify can read Alice and Bob separately with exact amounts
    const tradeRead = await router.createCaller(serviceContext('svc-trade')).preferences.safeMoneyFor({ userId: ALICE.toUpperCase() });
    expect(tradeRead).toMatchObject({ version: 1, configured: true, target: '8000', dayOffered: true });
    expect(tradeRead.bills).toEqual(aliceVal.bills);
    expect(tradeRead.silence).toEqual(aliceVal.silence);

    const notifyRead = await router.createCaller(serviceContext('svc-notify')).preferences.safeMoneyFor({ userId: BOB });
    expect(notifyRead).toMatchObject({ version: 1, configured: true, target: '500', dayOffered: false });
  });

  it('rejects non-exact money values and stale ifVersion writes', async () => {
    const router = createPreferencesRouter(createMemoryPreferencesSql());
    const alice = router.createCaller(personContext(ALICE));

    await expect(
      alice.preferences.set({
        namespace: SAFE_MONEY_NAMESPACE,
        value: { ...EMPTY_SAFE_MONEY_PREFERENCE, target: 8000 },
        ifVersion: 0,
        clientRequestId: 'num-reject',
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });

    const v1: SafeMoneyPreferenceValue = { ...EMPTY_SAFE_MONEY_PREFERENCE, target: '8000', targetUpdatedAt: NOW };
    await alice.preferences.set({
      namespace: SAFE_MONEY_NAMESPACE,
      value: v1,
      ifVersion: 0,
      clientRequestId: safeMoneyRequestId(ALICE, 0, v1),
    });

    const stale: SafeMoneyPreferenceValue = { ...EMPTY_SAFE_MONEY_PREFERENCE, target: '2000', targetUpdatedAt: NOW + 1 };
    await expect(
      alice.preferences.set({
        namespace: SAFE_MONEY_NAMESPACE,
        value: stale,
        ifVersion: 0,
        clientRequestId: safeMoneyRequestId(ALICE, 0, stale),
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('svc-identity: what a person arranged for themselves', () => {
  // Catches: somebody else's desks, keys or drawings, and one machine's change silently written over another's.
  it('keeps a setup for one person alone, and refuses a write on an older version', async () => {
    const router = createPreferencesRouter(createMemoryPreferencesSql());
    const alice = router.createCaller(personContext(ALICE)).preferences;
    const bob = router.createCaller(personContext(BOB)).preferences;
    const value: SetupValue = {
      'desk:boxes/all/own-1': { at: 5, is: { id: 'own-1', name: 'Mornings' } },
      'desk:keys/Buy': { at: 6, gone: true },
    };
    for (const namespace of SETUP_NAMESPACES) {
      const write = { namespace, value, ifVersion: 0, clientRequestId: setupRequestId({ userId: ALICE, namespace, ifVersion: 0, value }) };
      expect(await alice.set(write)).toEqual({ namespace, version: 1, value, outcome: 'stored' });
      expect(await alice.set(write)).toMatchObject({ version: 1 });
      expect(await alice.get({ namespace })).toEqual({ namespace, version: 1, value });
      expect(await bob.get({ namespace })).toEqual({ namespace, version: 0, value: null });
      const late = { namespace, value: {}, ifVersion: 0, clientRequestId: `another machine ${namespace}` };
      await expect(alice.set(late)).rejects.toThrow('preferences.version_conflict');
    }
  });

  // Catches: a record that an older desk left under this name. It failed every look, so those desks never followed their person.
  it('takes what an older desk left there as nothing arranged, and writes over it at its version', async () => {
    const left = { 'laptop-1': { left: ['markets', 'book'], right: ['ticket'] } };
    const sql = createMemoryPreferencesSql([[`${ALICE}:trade.desk.layouts`, { version: 7, value: left }]]);
    const { preferences } = createPreferencesRouter(sql).createCaller(personContext(ALICE));
    const namespace = 'trade.desk.layouts';
    expect(await preferences.get({ namespace })).toEqual({ namespace, version: 7, value: null });
    const value: SetupValue = { 'desk:boxes#order': { at: 5, is: ['own-1'] } };
    expect(await preferences.set({ namespace, value, ifVersion: 7, clientRequestId: 'the new one' })).toMatchObject({ version: 8, value });
    expect(await preferences.get({ namespace })).toEqual({ namespace, version: 8, value });
  });

  it('refuses what is no setup, and one that is too large', async () => {
    const { preferences } = createPreferencesRouter(createMemoryPreferencesSql()).createCaller(personContext(ALICE));
    const asked = { namespace: 'trade.desk.layouts', ifVersion: 0, clientRequestId: 'one' };
    await expect(preferences.set({ ...asked, value: [1] })).rejects.toThrow('identity.preferences_value_invalid');
    await expect(preferences.set({ ...asked, value: { a: { at: 1, is: 'x'.repeat(SETUP_RECORD_MAX) } } })).rejects.toThrow(
      'identity.preferences_value_invalid',
    );
  });
});
