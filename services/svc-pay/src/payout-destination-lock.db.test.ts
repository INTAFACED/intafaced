import { payLedgerOver } from './ledger-client.js';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { ActionApproval, ActionApprovalConsumeInput, Context } from '@intafaced/contracts';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ActionApprovalConsumer } from './action-approval-consume.js';
import { MerchantPayoutDestinationStore } from './merchant-payout-destination.js';
import { PayService } from './payment-service.js';
import { createPayRouter } from './router.js';
import { UserMoneyService } from './user-money-service.js';
import { PAY_DESTINATION_STEP_UP } from './payout-destination-change.js';
import { truncatePayForTest } from './payment-events-test-reset.js';
import { CryptoNativeAdapter } from './rails/crypto-native.js';
import { MemoryChain } from './rails/chain-port.js';
import { RailRegistry } from './rails/registry.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

const SECRET = 'svc-pay-payout-dest-lock-secret-at-least-32';
const authConfig = {
  secret: 'a-test-signing-secret-that-is-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const A = '0x0000000000000000000000000000000000000f01';
const B = '0x0000000000000000000000000000000000000f02';
const RAIL = 'crypto-native';

function openAdmin(): { url: string; stop: () => Promise<void> } {
  const url = process.env.TEST_DATABASE_URL?.trim();
  if (!url) throw new Error('TEST_DATABASE_URL is required');
  return { url, stop: async () => undefined };
}

async function ownerContext(userId: string): Promise<Context> {
  const { token } = await issueAccessToken(
    { userId, sessionId: randomUUID(), scopes: ['pay:read', 'pay:write'], tier: 'full', mfa: true },
    authConfig,
  );
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: randomUUID() };
}

async function refused(run: Promise<unknown>): Promise<{ trpc?: string; pay?: string; value?: unknown }> {
  try {
    return { value: await run };
  } catch (err) {
    const error = err as { code?: string; message?: string };
    return { trpc: error.code, pay: /pay\.[a-z0-9_.]+/.exec(error.message ?? '')?.[0] };
  }
}

function acceptingApprovals(): ActionApprovalConsumer {
  return {
    async consume(input: ActionApprovalConsumeInput): Promise<ActionApproval> {
      const userId = input.principalUserId ?? 'missing';
      return {
        approvalId: input.approvalId,
        actionType: PAY_DESTINATION_STEP_UP,
        targetService: 'svc-pay',
        targetId: PAY_DESTINATION_STEP_UP,
        expectedVersion: '1',
        payloadHash: input.payloadHash,
        requesterId: userId,
        approverId: userId,
        policyVersion: '1',
        createdAt: '2026-10-17T00:00:00.000Z',
        expiresAt: '2026-10-17T00:05:00.000Z',
        status: 'CONSUMED',
        operationId: input.operationId,
        kind: 'same_person',
      };
    },
  };
}

describe('payout destination lock', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let chain: MemoryChain;
  let pay: PayService;
  let book: MerchantPayoutDestinationStore;
  let now = new Date('2026-10-17T00:00:00.000Z');

  beforeAll(async () => {
    const admin = openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
  }, 180_000);

  beforeEach(async () => {
    await truncatePayForTest(sql, 'pay', 'TRUNCATE pay.merchants RESTART IDENTITY CASCADE');
    now = new Date('2026-10-17T00:00:00.000Z');
    ledger = new MemoryLedger();
    chain = new MemoryChain();
    const rails = new RailRegistry([new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 })]);
    book = new MerchantPayoutDestinationStore(sql, () => now);
    pay = new PayService(sql, payLedgerOver(ledger), rails, {
      payoutDestinations: book,
      checkoutRiskBand: 'low',
      linkDefaultTtlDays: 30,
      linkMaxTtlDays: 365,
      checkoutSessionTtlSeconds: 900,
      maxOpenSessionsPerLink: 25,
    });
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 60_000);

  it('J-merchant-02 #5 through the router: saved Unverified, verified into the hold, Active at activatesAt, one row throughout', async () => {
    const previousHold = process.env.PAY_DESTINATION_HOLD_SECONDS;
    process.env.PAY_DESTINATION_HOLD_SECONDS = '45';
    try {
      // The router's change door runs on the wall clock, so the store and the list read share it here.
      now = new Date();
      const clocked = new PayService(
        sql,
        payLedgerOver(ledger),
        new RailRegistry([new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 })]),
        {
          payoutDestinations: book,
          checkoutRiskBand: 'low',
          linkDefaultTtlDays: 30,
          linkMaxTtlDays: 365,
          checkoutSessionTtlSeconds: 900,
          maxOpenSessionsPerLink: 25,
          now: () => now,
        },
      );
      const owner = randomUUID();
      const merchant = await clocked.createMerchant({ userId: owner, pricing: { feeBps: 0 } });
      const rails = new RailRegistry([new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 })]);
      const caller = createPayRouter(
        clocked,
        rails,
        new UserMoneyService(sql, payLedgerOver(ledger), rails, { operatorCreditRails: [] }),
        null,
        book,
        acceptingApprovals(),
        null,
        undefined,
        sql,
      ).createCaller(await ownerContext(owner));
      const list = async () => (await caller.merchant.payoutDestinations.list({ merchantId: merchant.id, limit: 10 })).items;

      const saved = await caller.merchant.payoutDestinations.add({ merchantId: merchant.id, railId: RAIL, kind: 'crypto', ref: A });
      expect(saved).toEqual({ status: 'unverified', railId: RAIL, kind: 'crypto', ref: A, activatesAt: null });
      const [unverified] = await list();
      expect(unverified).toMatchObject({ railId: RAIL, kind: 'crypto', state: 'unverified', activatesAt: null });
      await expect(book.require({ merchantId: merchant.id, railId: RAIL })).rejects.toMatchObject({
        code: 'pay.payout_destination_unverified',
      });

      // Verify verifies the saved address: another one is refused by name and nothing is written.
      expect(
        await refused(
          caller.merchant.setPayoutDestination({ merchantId: merchant.id, railId: RAIL, kind: 'crypto', ref: B, stepUpApprovalId: 'ok-b' }),
        ),
      ).toEqual({ trpc: 'CONFLICT', pay: 'pay.destination_verify_mismatch' });
      expect(await list()).toEqual([unverified]);
      const verified = await caller.merchant.setPayoutDestination({
        merchantId: merchant.id,
        railId: RAIL,
        kind: 'crypto',
        ref: A,
        stepUpApprovalId: 'ok',
      });
      expect(verified.status).toBe('held');
      const stored = async () =>
        (
          await sql<Array<{ verified: boolean; verified_at: Date; activates_at: Date }>>`
            SELECT verified, verified_at, activates_at FROM pay.merchant_payout_destinations WHERE merchant_id = ${merchant.id}
          `
        )[0]!;
      const verifiedAt = await stored();
      expect(verifiedAt.activates_at.getTime() - verifiedAt.verified_at.getTime()).toBe(45_000);
      // Fail closed: while held the row is stored verified = false, so code that reads only `verified` never pays it.
      expect(verifiedAt.verified).toBe(false);
      expect(verified.activatesAt).toBe(verifiedAt.activates_at.toISOString());
      const [held] = await list();
      expect(held).toEqual({ ...unverified, state: 'held', activatesAt: verified.activatesAt });
      // Verifying again keeps the first end.
      expect(
        await caller.merchant.setPayoutDestination({
          merchantId: merchant.id,
          railId: RAIL,
          kind: 'crypto',
          ref: A,
          stepUpApprovalId: 'ok-2',
        }),
      ).toEqual(verified);
      // A save over a verified destination is refused and changes nothing.
      expect(
        await refused(caller.merchant.payoutDestinations.add({ merchantId: merchant.id, railId: RAIL, kind: 'crypto', ref: B })),
      ).toEqual({
        trpc: 'CONFLICT',
        pay: 'pay.payout_destination_verified_locked',
      });

      // A held row is locked like an active one: remove (the unverified-only door) refuses it and deletes nothing.
      const [heldRow] = await list();
      expect(await refused(caller.merchant.payoutDestinations.remove({ merchantId: merchant.id, destinationId: heldRow!.id }))).toEqual({
        trpc: 'CONFLICT',
        pay: 'pay.payout_destination_verified_locked',
      });
      now = new Date(Date.parse(verified.activatesAt!) - 1);
      expect((await list())[0]?.state).toBe('held');
      expect((await stored()).verified).toBe(false);
      now = new Date(verified.activatesAt!);
      const [active] = await list();
      expect(active).toEqual({ ...unverified, state: 'active', activatesAt: null });
      // The list promoted it under the row lock: only now is it stored verified.
      expect((await stored()).verified).toBe(true);
      expect(await book.require({ merchantId: merchant.id, railId: RAIL })).toEqual({ kind: 'crypto', ref: A });
    } finally {
      if (previousHold === undefined) delete process.env.PAY_DESTINATION_HOLD_SECONDS;
      else process.env.PAY_DESTINATION_HOLD_SECONDS = previousHold;
    }
  });
});
