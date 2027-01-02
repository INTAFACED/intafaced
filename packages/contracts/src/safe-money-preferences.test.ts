import { describe, expect, it, vi } from 'vitest';
import {
  EMPTY_SAFE_MONEY_PREFERENCE,
  SAFE_MONEY_NAMESPACE,
  effectiveSafeMoneyTarget,
  mergeSafeMoneyPreferences,
  safeMoneyPreferenceValueSchema,
  safeMoneyRequestId,
  withPots,
  withTarget,
  type SafeMoneyPreferenceValue,
} from './safe-money-preferences.js';
import { createIdentitySafeMoneyClient } from './identity-safe-money-client.js';
import { IDENTITY_SAFE_MONEY_CALLERS, IDENTITY_SAFE_MONEY_PROCEDURE, safeMoneyAnswer } from './identity-safe-money.js';

const NOW = Date.UTC(2026, 11, 26, 10, 0, 0);
const DAY_MS = 86_400_000;

describe('safe-money-preferences contract', () => {
  it('accepts exact decimal strings and rejects numbers, negatives, leading zeros, and malformed bills', () => {
    const valid: SafeMoneyPreferenceValue = {
      target: '8000.50',
      targetUpdatedAt: NOW,
      winHandledAt: NOW - 1000,
      bills: [
        { id: 'bill:rent', name: 'Rent', amount: '2000', dueAt: NOW + 5 * DAY_MS, updatedAt: NOW },
        { id: 'bill:power', name: 'Power', amount: '145.75', dueAt: NOW + 10 * DAY_MS, locked: true },
      ],
      removedBills: { 'bill:old': NOW - 5000 },
      silence: { ignored: { 'start:safe-shortfall': 2 }, until: { 'win:2026-12-26': NOW + DAY_MS } },
      dayOffered: true,
    };
    expect(safeMoneyPreferenceValueSchema.safeParse(valid).success).toBe(true);

    // JS number instead of exact decimal string -> REFUSED
    expect(safeMoneyPreferenceValueSchema.safeParse({ ...valid, target: 8000 }).success).toBe(false);
    // Negative decimal -> REFUSED
    expect(safeMoneyPreferenceValueSchema.safeParse({ ...valid, target: '-100' }).success).toBe(false);
    // Leading zeros / commas / scientific notation / >18 decimals -> REFUSED
    expect(safeMoneyPreferenceValueSchema.safeParse({ ...valid, target: '00' }).success).toBe(false);
    expect(safeMoneyPreferenceValueSchema.safeParse({ ...valid, target: '8,000' }).success).toBe(false);
    expect(safeMoneyPreferenceValueSchema.safeParse({ ...valid, target: '1e5' }).success).toBe(false);
    expect(safeMoneyPreferenceValueSchema.safeParse({ ...valid, target: '1.' + '1'.repeat(19) }).success).toBe(false);
    // Zero bill amount -> REFUSED
    expect(
      safeMoneyPreferenceValueSchema.safeParse({
        ...valid,
        bills: [{ id: 'bill:zero', name: 'Zero', amount: '0', dueAt: NOW + DAY_MS }],
      }).success,
    ).toBe(false);
    // Duplicate bill IDs -> REFUSED
    expect(
      safeMoneyPreferenceValueSchema.safeParse({
        ...valid,
        bills: [
          { id: 'dup', name: 'Rent', amount: '2000', dueAt: NOW + DAY_MS },
          { id: 'dup', name: 'Power', amount: '100', dueAt: NOW + DAY_MS },
        ],
      }).success,
    ).toBe(false);
    // Unknown extra property -> REFUSED (.strict())
    expect(safeMoneyPreferenceValueSchema.safeParse({ ...valid, userId: 'other' }).success).toBe(false);
  });

  // Catches: a pot that is lost or adds money when two devices save at once, and pots that say more is kept apart than is.
  it('keeps pots inside the figure and gives both devices the same ones', () => {
    const pot = (id: string, amount: string) => ({ id, name: id, amount });
    expect(withPots(null, [pot('tax', '0.1'), pot('rent', '0.2')]).target).toBe('0.3');
    expect(withPots('1000', [pot('tax', '400')]).target).toBe('1000');
    expect(withPots('1000', [pot('tax', '400'), pot('rent', '600.000000000000000001')]).target).toBe('1000.000000000000000001');
    expect(withPots('1000', [])).toEqual({ target: '1000' });
    expect(withTarget('400', [pot('tax', '400')]).pots).toHaveLength(1);
    expect(withTarget('399.99', [pot('tax', '400')])).toEqual({ target: '399.99' });
    expect(withTarget(null, [pot('tax', '400')])).toEqual({ target: null });

    const at = (targetUpdatedAt: number, target: string, ...pots: ReturnType<typeof pot>[]): SafeMoneyPreferenceValue => ({
      ...EMPTY_SAFE_MONEY_PREFERENCE,
      target,
      targetUpdatedAt,
      ...(pots.length ? { pots } : {}),
    });
    const older = at(NOW, '1000', pot('tax', '900')),
      newer = at(NOW + 1, '500', pot('rent', '300')),
      bare = at(NOW + 2, '100');
    for (const [a, b, want] of [
      [older, newer, newer],
      [newer, bare, bare],
      [at(NOW, '500'), at(NOW, '500', pot('rent', '300')), at(NOW, '500', pot('rent', '300'))],
    ] as const) {
      expect(mergeSafeMoneyPreferences(a, b, NOW)).toEqual(want);
      expect(mergeSafeMoneyPreferences(b, a, NOW)).toEqual(want);
    }
    // The same dollars are never for a pot and for a bill.
    const bills = [{ id: 'b', name: 'Rent', amount: '1000', dueAt: NOW + DAY_MS }];
    expect(effectiveSafeMoneyTarget({ ...newer, bills }, NOW)).toBe('1300');
    expect(effectiveSafeMoneyTarget({ ...newer, target: '2000', bills }, NOW)).toBe('2000');
    expect(safeMoneyPreferenceValueSchema.safeParse(newer).success).toBe(true);
    expect(safeMoneyPreferenceValueSchema.safeParse(at(NOW, '5', pot('a', '0'))).success).toBe(false);
  });

  it('computes exact unified effectiveSafeMoneyTarget using BigInt without floats', () => {
    expect(effectiveSafeMoneyTarget(EMPTY_SAFE_MONEY_PREFERENCE, NOW)).toBeNull();
    expect(
      effectiveSafeMoneyTarget(
        {
          target: null,
          bills: [
            { id: 'b1', name: 'Rent', amount: '1999.99', dueAt: NOW + 4 * DAY_MS },
            { id: 'b2', name: 'Power', amount: '0.01', dueAt: NOW + 10 * DAY_MS },
            { id: 'b3', name: 'Paid', amount: '500', dueAt: NOW + 5 * DAY_MS, locked: true },
            { id: 'b4', name: 'Far', amount: '9000', dueAt: NOW + 60 * DAY_MS },
          ],
        },
        NOW,
      ),
    ).toBe('2000');
    expect(
      effectiveSafeMoneyTarget(
        {
          target: '8000.123456789012345678',
          bills: [{ id: 'b1', name: 'Rent', amount: '2000', dueAt: NOW + 4 * DAY_MS }],
        },
        NOW,
      ),
    ).toBe('8000.123456789012345678');

    // Sum exceeding 18 integer digits must still compare cleanly against an explicit target
    expect(
      effectiveSafeMoneyTarget(
        {
          target: '1',
          bills: [
            { id: 'b1', name: 'Big1', amount: '999999999999999999', dueAt: NOW + 4 * DAY_MS },
            { id: 'b2', name: 'Big2', amount: '1', dueAt: NOW + 5 * DAY_MS },
          ],
        },
        NOW,
      ),
    ).toBe('1000000000000000000');
  });

  it('mergeSafeMoneyPreferences is commutative, idempotent, preserves newer server values, and respects bill tombstones', () => {
    const server: SafeMoneyPreferenceValue = {
      target: '8000',
      targetUpdatedAt: NOW + 500,
      winHandledAt: NOW + 100,
      bills: [{ id: 'bill:rent', name: 'Rent', amount: '2000', dueAt: NOW + 5 * DAY_MS, updatedAt: NOW + 200 }],
      removedBills: { 'bill:deleted': NOW + 300 },
      silence: { ignored: { 'start:safe-shortfall': 2, 'leave:BTC-PERP:no-stop': 1 }, until: { 'day:1': NOW + 10_000 } },
      dayOffered: true,
    };
    const local: SafeMoneyPreferenceValue = {
      target: '5000',
      targetUpdatedAt: NOW + 100, // older than server!
      winHandledAt: NOW + 400, // newer than server!
      bills: [
        { id: 'bill:deleted', name: 'Old', amount: '50', dueAt: NOW + 2 * DAY_MS, updatedAt: NOW + 50 }, // deleted on server!
        { id: 'bill:power', name: 'Power', amount: '300', dueAt: NOW + 8 * DAY_MS, updatedAt: NOW + 250 }, // new!
      ],
      silence: { ignored: { 'start:safe-shortfall': 3, 'win:1': 1 }, until: { 'day:1': NOW + 20_000 } },
      dayOffered: false,
    };

    const ab = mergeSafeMoneyPreferences(server, local, NOW);
    const ba = mergeSafeMoneyPreferences(local, server, NOW);
    expect(ab).toEqual(ba);
    expect(mergeSafeMoneyPreferences(ab, ab, NOW)).toEqual(ab);

    // Newer server target wins over older browser target; newer clear also wins over older browser target
    expect(ab.target).toBe('8000');
    expect(ab.targetUpdatedAt).toBe(NOW + 500);
    // Win handled takes max
    expect(ab.winHandledAt).toBe(NOW + 400);
    // Deleted bill stays deleted; both surviving bills kept
    expect(ab.bills.map((b) => b.id)).toEqual(['bill:rent', 'bill:power']);
    // Silence merges by max count / max until; dayOffered is monotonic true
    expect(ab.silence.ignored).toEqual({ 'start:safe-shortfall': 3, 'leave:BTC-PERP:no-stop': 1, 'win:1': 1 });
    expect(ab.silence.until).toEqual({ 'day:1': NOW + 20_000 });
    expect(ab.dayOffered).toBe(true);

    // Explicit newer clear (target: null, targetUpdatedAt newer) beats older local non-null target
    const clearedServer: SafeMoneyPreferenceValue = { ...EMPTY_SAFE_MONEY_PREFERENCE, target: null, targetUpdatedAt: NOW + 900 };
    expect(mergeSafeMoneyPreferences(clearedServer, local, NOW).target).toBeNull();

    // Deterministic idempotency key is independent of object key order
    expect(safeMoneyRequestId('USER-1', 2, ab)).toBe(safeMoneyRequestId('user-1', 2, ba));
    expect(safeMoneyRequestId('user-1', 2, ab).startsWith(`${SAFE_MONEY_NAMESPACE}:user-1:2:`)).toBe(true);
  });

  it('S2S identity safe-money client calls preferences.safeMoneyFor and reports unavailable honestly on failure', async () => {
    expect(IDENTITY_SAFE_MONEY_CALLERS).toEqual(['svc-trade', 'svc-notify']);
    const secret = 'a-service-secret-that-is-clearly-at-least-thirty-two-bytes-long';
    const payload = safeMoneyAnswer(3, {
      ...EMPTY_SAFE_MONEY_PREFERENCE,
      target: '8000',
      targetUpdatedAt: NOW,
      bills: [{ id: 'bill:rent', name: 'Rent', amount: '2000', dueAt: NOW + 5 * DAY_MS }],
      silence: { ignored: { 'start:safe-shortfall': 3 } },
      dayOffered: true,
    });
    const fetcher = vi.fn(async (url: string | URL) => {
      expect(String(url)).toBe(`http://svc-identity.internal:4002/trpc/${IDENTITY_SAFE_MONEY_PROCEDURE}`);
      return new Response(JSON.stringify({ result: { data: payload } }), { status: 200 });
    });

    const client = createIdentitySafeMoneyClient({
      identityUrl: 'http://svc-identity.internal:4002',
      secret,
      s2s: undefined,
      service: 'svc-trade',
      fetcher: fetcher as typeof fetch,
    });
    const ok = await client.read({ userId: '11111111-1111-4111-8111-111111111111' });
    expect(ok).toEqual({ state: 'read', data: payload });

    const failing = createIdentitySafeMoneyClient({
      identityUrl: 'http://svc-identity.internal:4002',
      secret,
      s2s: undefined,
      fetcher: (async () => new Response('boom', { status: 503 })) as typeof fetch,
    });
    expect(await failing.read({ userId: '11111111-1111-4111-8111-111111111111' })).toEqual({
      state: 'unavailable',
      code: 'identity.safe_money_unavailable',
    });
  });
});
