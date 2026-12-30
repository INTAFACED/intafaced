import { tradeAdminUrl } from '../trade-database.testkit.js';
import { readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, afterEach, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { Context, IdentityOperationDecision, IdentityOperationIntent, IdentityOperationDecisionPort } from '@intafaced/contracts';
import { principalFor } from '../spot/testing.js';
import { toCcxtError } from '../ccxt-errors.js';
import { TradingControlError, TradingControls, type LiveTradingOperatorPort } from './trading-controls.js';
import { riskPass } from './risk-pass.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const user = 'a1111111-1111-4111-8111-111111111111';
const founder = 'b1111111-1111-4111-8111-111111111111';
const other = 'c1111111-1111-4111-8111-111111111111';
const actor = (id = founder): Context & { principal: ReturnType<typeof principalFor> } => ({
  principal: { ...principalFor(id), mfa: true },
  region: 'XX',
  service: null,
  requestId: randomUUID(),
});
const command = (version = '0', action: 'restrict' | 'restore' = 'restrict') => ({
  requestId: randomUUID(),
  target: { area: 'trading' as const, userId: user },
  action,
  reason: 'Operator investigation',
  expectedVersion: version,
});
class Identity implements IdentityOperationDecisionPort {
  readonly rows = new Map<string, IdentityOperationDecision>();
  fail = false;
  onGrant?: () => Promise<void>;
  async decide({
    mode,
    intent,
  }: {
    mode: 'grant' | 'resolve_or_cancel';
    intent: IdentityOperationIntent;
  }): Promise<IdentityOperationDecision> {
    if (this.fail) return { status: 'unavailable', code: 'authority.unavailable' };
    const key = intent.operation.userId + ':' + intent.businessId;
    const old = this.rows.get(key);
    if (old) return old;
    const decision: IdentityOperationDecision =
      mode === 'grant'
        ? { intent, status: 'granted', grantId: randomUUID(), identityVersion: '0', decidedAt: new Date(TEST_NOW_MS).toISOString() }
        : { intent, status: 'cancelled', code: 'admission.cancelled', decidedAt: new Date(TEST_NOW_MS).toISOString() };
    this.rows.set(key, decision);
    if (mode === 'grant') await this.onGrant?.();
    return decision;
  }
}

const drizzle = new URL('../../drizzle/', import.meta.url);

describe('Owned trading restrictions and identity decision handshake (real PostgreSQL)', () => {
  let db: TestDatabase;
  let identity: Identity;
  let allowed: boolean;
  let controls: TradingControls;
  const operators: LiveTradingOperatorPort = { check: async () => (allowed ? 'enabled' : 'denied') };
  beforeAll(async () => {
    db = await createTestDatabase({
      url: await tradeAdminUrl(),
      service: 'trade',
      migrations: readdirSync(drizzle)
        .filter((f) => f.endsWith('.sql'))
        .sort()
        .map((f) => readFileSync(new URL(f, drizzle), 'utf8')),
    });
  }, 30_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);
  beforeEach(async () => {
    await db.sql`TRUNCATE trade.account_restrictions, trade.account_control_history, trade.account_control_requests, trade.operation_intents`;
    allowed = true;
    identity = new Identity();
    controls = new TradingControls(db.sql, operators, identity);
  });
  it('persists immutable original payload and recovery after restriction; altered retry refuses', async () => {
    const original = { qty: '1', price: '2' };
    const admission = await controls.admit(principalFor(user), riskPass('order.place', 'not_an_order_on_our_book'), 'order:1', original);
    await controls.change(actor(), command());
    expect(await controls.admit(principalFor(user), riskPass('order.place', 'not_an_order_on_our_book'), 'order:1', original)).toEqual(
      admission,
    );
    expect(await controls.recover(user, 'order:1')).toMatchObject({ payload: original, admission });
    await expect(
      controls.admit(principalFor(user), riskPass('order.place', 'not_an_order_on_our_book'), 'order:1', { qty: '2', price: '2' }),
    ).rejects.toMatchObject({
      code: 'operation.conflict',
    });
    await expect(
      controls.admit(principalFor(user), riskPass('order.place', 'not_an_order_on_our_book'), 'order:2', original),
    ).rejects.toMatchObject({
      code: 'trade.desk_restricted',
    });
    await expect(db.sql`UPDATE trade.operation_intents SET payload = '{}' WHERE business_id = 'order:1'`).rejects.toMatchObject({
      code: '23514',
    });
    await expect(db.sql`DELETE FROM trade.account_control_history`).rejects.toMatchObject({ code: '23514' });
  });
  it("refuses by its own code, with the freeze reason, when identity cancels under the owner's own freeze (J-wallet-13 #2)", async () => {
    const selfFrozen: IdentityOperationDecisionPort = {
      decide: async ({ intent }) => ({
        status: 'cancelled',
        intent,
        code: 'identity.account_frozen_self',
        decidedAt: new Date(TEST_NOW_MS).toISOString(),
      }),
    };
    const first = new TradingControls(db.sql, operators, selfFrozen);
    const refused = await first
      .admit(principalFor(user), riskPass('order.place', 'not_an_order_on_our_book'), 'self-frozen', { qty: '1' })
      .catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(TradingControlError);
    expect(refused).toMatchObject({ code: 'identity.account_frozen_self' });
    expect((refused as Error).message).toMatch(/you froze this account/);
    const mapped = toCcxtError(refused);
    expect(mapped).toMatchObject({ status: 403, body: { code: 'PermissionDenied', intafacedCode: 'identity.account_frozen_self' } });
    expect(mapped?.body.message).toMatch(/you froze this account/);
    const restarted = new TradingControls(db.sql, operators, identity);
    await expect(
      restarted.admit(principalFor(user), riskPass('order.place', 'not_an_order_on_our_book'), 'self-frozen', { qty: '1' }),
    ).rejects.toMatchObject({
      code: 'identity.account_frozen_self',
    });
  });
  it('cancels every uncertain marked intent before restriction; identity outage refuses without pretending restriction committed', async () => {
    identity.fail = true;
    for (const businessId of ['pending-a', 'pending-b'])
      await expect(
        controls.admit(principalFor(user), riskPass('order.place', 'not_an_order_on_our_book'), businessId, { qty: '1' }),
      ).rejects.toThrow();
    expect(await controls.change(actor(), command())).toMatchObject({
      outcome: 'refused',
      code: 'authority.unavailable',
      current: { restricted: false },
    });
    identity.fail = false;
    expect(await controls.change(actor(), command())).toMatchObject({ outcome: 'changed' });
    const rows = await db.sql`SELECT decision->>'status' AS status FROM trade.operation_intents ORDER BY business_id`;
    expect(rows.map((row) => row.status)).toEqual(['cancelled', 'cancelled']);
    await expect(
      controls.admit(principalFor(user), riskPass('order.place', 'not_an_order_on_our_book'), 'pending-a', { qty: '1' }),
    ).rejects.toMatchObject({
      code: 'trade.desk_restricted',
    });
  });
  it.each(['algo.child'] as const)(
    'parent grant does not admit fresh %s after restriction; old parents have no provenance',
    async (kind) => {
      const parent = await controls.admit(principalFor(user), riskPass('strategy.start', 'not_an_order_on_our_book'), 'strategy:1', {
        schedule: 'immutable',
      });
      await expect(
        controls.admit(
          principalFor(user),
          riskPass(kind, 'not_an_order_on_our_book'),
          'old-child',
          {},
          { parentBusinessId: 'missing', parentGrantId: parent.admissionId },
        ),
      ).rejects.toMatchObject({ code: 'auth.credential_denied' });
      expect(
        await controls.admit(
          principalFor(user),
          riskPass(kind, 'not_an_order_on_our_book'),
          'child:1',
          {},
          { parentBusinessId: 'strategy:1', parentGrantId: parent.admissionId },
        ),
      ).toMatchObject({ status: 'committed' });
      await controls.change(actor(), command());
      await expect(
        controls.admit(
          principalFor(user),
          riskPass(kind, 'not_an_order_on_our_book'),
          'child:2',
          {},
          { parentBusinessId: 'strategy:1', parentGrantId: parent.admissionId },
        ),
      ).rejects.toMatchObject({ code: 'trade.desk_restricted' });
    },
  );
  it('refuses a standing instruction for a restricted account and a malformed instruction id', async () => {
    const instructionId = 'f1111111-1111-4111-8111-111111111111';
    await controls.change(actor(), command());
    await expect(
      controls.admitStanding(user, instructionId, riskPass('order.place', 'not_an_order_on_our_book'), 'convert:q2', {}),
    ).rejects.toMatchObject({
      code: 'trade.desk_restricted',
    });
    await expect(
      controls.admitStanding(other, 'not-a-uuid', riskPass('order.place', 'not_an_order_on_our_book'), 'convert:q3', {}),
    ).rejects.toThrow();
    expect(identity.rows.size).toBe(0);
  });
});
