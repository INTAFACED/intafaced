import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SESSION_SCOPES } from '@intafaced/auth';
import type { ActionApproval, ActionApprovalConsumeInput, Context } from '@intafaced/contracts';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ActionApprovalConsumer } from './action-approval-consume.js';
import { payLedgerOver } from './ledger-client.js';
import { MerchantPayoutDestinationStore } from './merchant-payout-destination.js';
import { teamReadFromSql } from './merchant-team-read.js';
import { PayService } from './payment-service.js';
import { truncatePayForTest } from './payment-events-test-reset.js';
import { PAY_DESTINATION_STEP_UP } from './payout-destination-change.js';
import { RailRegistry } from './rails/registry.js';
import { createPayRouter } from './router.js';
import { SubMerchantService } from './submerchants.js';
import type { UserMoneyService } from './user-money-service.js';

// PH-merchant-17: whoever can inspect a merchant's payout destinations — a sub-merchant tree ancestor, an
// explicit settlement.payout grantee, or a read-only team role — cannot change where its payouts go.

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

const RAIL = 'crypto-native';
const BANK_RAIL = 'bank-payout';
const VERIFIED = '0x0000000000000000000000000000000000000f01';
const SWAP = '0x0000000000000000000000000000000000000f02';
const SAVED_IBAN = 'DE89370400440532013000';
const SWAP_IBAN = 'GB82WEST12345698765432';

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

function contextOf(userId: string, opts: { apiKey?: boolean } = {}): Context {
  return {
    principal: {
      userId,
      sub: userId,
      sid: randomUUID(),
      ...(opts.apiKey ? { kid: randomUUID() } : {}),
      scopes: [...SESSION_SCOPES, 'pay:read', 'pay:write', 'pay:payout'],
      mfa: !opts.apiKey,
      tier: 'full',
      expiresAt: new Date('2099-01-01T00:00:00Z'),
    },
    service: null,
    region: 'DE',
    requestId: randomUUID(),
  } as Context;
}

async function outcome(run: Promise<unknown>): Promise<{ ok: true } | { ok: false; trpc?: string; pay?: string }> {
  try {
    await run;
    return { ok: true };
  } catch (err) {
    const error = err as { code?: string; message?: string };
    return { ok: false, trpc: error.code, pay: /pay\.[a-z0-9_.]+/.exec(error.message ?? '')?.[0] };
  }
}

describe('PH-merchant-17: inspecting a merchant never reaches its payout beneficiary', { timeout: 60_000 }, () => {
  let db: TestDatabase;
  let sql!: TestDatabase['sql'];
  let trees: SubMerchantService;
  let book: MerchantPayoutDestinationStore;
  let pay: PayService;
  const previousHold = process.env.PAY_DESTINATION_HOLD_SECONDS;

  beforeAll(async () => {
    process.env.PAY_DESTINATION_HOLD_SECONDS = '3600';
    db = await createTestDatabase({ service: 'pay', migrations });
    sql = db.sql;
  }, 180_000);

  afterAll(async () => {
    if (previousHold === undefined) delete process.env.PAY_DESTINATION_HOLD_SECONDS;
    else process.env.PAY_DESTINATION_HOLD_SECONDS = previousHold;
    await db?.drop();
  }, 60_000);

  beforeEach(async () => {
    await truncatePayForTest(sql, 'pay', 'TRUNCATE pay.merchants RESTART IDENTITY CASCADE');
    trees = new SubMerchantService(sql);
    book = new MerchantPayoutDestinationStore(sql);
    pay = new PayService(sql, payLedgerOver(new MemoryLedger()), new RailRegistry([]), {
      payoutDestinations: book,
      checkoutRiskBand: 'low',
      linkDefaultTtlDays: 30,
      linkMaxTtlDays: 365,
      checkoutSessionTtlSeconds: 900,
      maxOpenSessionsPerLink: 25,
    });
  });

  const api = (ctx: Context) =>
    createPayRouter(
      pay,
      new RailRegistry([]),
      {} as UserMoneyService,
      trees,
      book,
      acceptingApprovals(),
      teamReadFromSql(sql),
      undefined,
      sql,
    ).createCaller(ctx);

  async function node(parentId: string | null) {
    const id = randomUUID();
    const userId = randomUUID();
    await sql`
      INSERT INTO pay.merchants (id, user_id, parent_merchant_id, status, pricing)
      VALUES (${id}, ${userId}, ${parentId}, 'active', '{"feeBps":0}')
    `;
    return { id, userId };
  }

  async function member(merchantId: string, role: 'admin' | 'finance' | 'developer' | 'viewer', invitedBy: string) {
    const userId = randomUUID();
    await sql`
      INSERT INTO pay.merchant_team_members (merchant_id, user_id, role, status, invited_by, activated_at)
      VALUES (${merchantId}, ${userId}, ${role}, 'active', ${invitedBy}, now())
    `;
    return userId;
  }

  async function bookRows(merchantId: string) {
    return sql`
      SELECT id, rail_id, kind, ref, verified, verified_at, activates_at, pending_kind, pending_ref, pending_activates_at, is_default
        FROM pay.merchant_payout_destinations
       WHERE merchant_id = ${merchantId}
       ORDER BY rail_id
    `;
  }

  async function world() {
    const root = await node(null);
    const middle = await node(root.id);
    const child = await node(middle.id);
    await trees.grantPermission({
      actorMerchantId: root.id,
      granteeMerchantId: middle.id,
      subjectMerchantId: child.id,
      area: 'settlement.payout',
      reason: 'Inspect child payouts',
      actorId: root.userId,
      actorScope: 'pay:write',
    });
    await book.seedVerified({ merchantId: child.id, railId: RAIL, kind: 'crypto', ref: VERIFIED });
    await book.persist({ merchantId: child.id, railId: BANK_RAIL, kind: 'bank', ref: SAVED_IBAN });
    const inspectors = {
      'tree root': root.userId,
      'settlement.payout grantee': middle.userId,
      'team viewer': await member(child.id, 'viewer', child.userId),
      'team developer': await member(child.id, 'developer', child.userId),
      'team finance': await member(child.id, 'finance', child.userId),
    };
    const [verified] = await sql<Array<{ id: string }>>`
      SELECT id FROM pay.merchant_payout_destinations WHERE merchant_id = ${child.id} AND rail_id = ${RAIL}
    `;
    const [saved] = await sql<Array<{ id: string }>>`
      SELECT id FROM pay.merchant_payout_destinations WHERE merchant_id = ${child.id} AND rail_id = ${BANK_RAIL}
    `;
    return { root, middle, child, inspectors, verifiedId: verified!.id, savedId: saved!.id };
  }

  it('each inspector can read the destinations, and every write to them is refused with the book left exactly as it was', async () => {
    const w = await world();
    const before = await bookRows(w.child.id);
    expect(before).toHaveLength(2);

    for (const [who, userId] of Object.entries(w.inspectors)) {
      const caller = api(contextOf(userId));
      const listed = await caller.merchant.payoutDestinations.list({ merchantId: w.child.id, limit: 10 });
      expect(listed.items.map((i) => i.id).sort(), `${who} can inspect`).toEqual([w.verifiedId, w.savedId].sort());

      const writes: Record<string, () => Promise<unknown>> = {
        setDefault: () => caller.merchant.payoutDestinations.setDefault({ merchantId: w.child.id, destinationId: w.savedId }),
        remove: () => caller.merchant.payoutDestinations.remove({ merchantId: w.child.id, destinationId: w.savedId }),
        add: () => caller.merchant.payoutDestinations.add({ merchantId: w.child.id, railId: BANK_RAIL, kind: 'bank', ref: SWAP_IBAN }),
        change: () =>
          caller.merchant.payoutDestinations.change({
            merchantId: w.child.id,
            railId: RAIL,
            kind: 'crypto',
            ref: SWAP,
            stepUpApprovalId: 'step-up-ok',
          }),
        setPayoutDestination: () =>
          caller.merchant.setPayoutDestination({
            merchantId: w.child.id,
            railId: RAIL,
            kind: 'crypto',
            ref: SWAP,
            stepUpApprovalId: 'step-up-ok',
          }),
        cancelHold: () => caller.merchant.payoutDestinations.cancelHold({ merchantId: w.child.id, destinationId: w.verifiedId }),
      };
      const onTeam = who.startsWith('team ');
      for (const [write, run] of Object.entries(writes)) {
        const got = await outcome(run());
        expect(got, `${who} → ${write}`).toMatchObject(
          onTeam
            ? { ok: false, trpc: 'FORBIDDEN', pay: 'pay.destination_role_forbidden' }
            : { ok: false, trpc: 'NOT_FOUND', pay: 'pay.merchant_not_found' },
        );
      }
    }

    expect(await bookRows(w.child.id)).toEqual(before);
    expect((await book.require({ merchantId: w.child.id, railId: RAIL })).ref).toBe(VERIFIED);
  });

  it('a tree ancestor gets the same refusal for a merchant that does not exist (no existence oracle)', async () => {
    const w = await world();
    const caller = api(contextOf(w.root.userId));
    const real = await outcome(caller.merchant.payoutDestinations.setDefault({ merchantId: w.child.id, destinationId: w.savedId }));
    const ghost = await outcome(caller.merchant.payoutDestinations.setDefault({ merchantId: randomUUID(), destinationId: w.savedId }));
    expect(real).toEqual(ghost);
  });

  it('the owner still chooses the default and removes an unverified destination, but not by API key', async () => {
    const w = await world();
    const byKey = api(contextOf(w.child.userId, { apiKey: true }));
    expect(await outcome(byKey.merchant.payoutDestinations.setDefault({ merchantId: w.child.id, destinationId: w.savedId }))).toMatchObject(
      {
        ok: false,
        pay: 'pay.destination_api_key_refused',
      },
    );
    expect(await outcome(byKey.merchant.payoutDestinations.remove({ merchantId: w.child.id, destinationId: w.savedId }))).toMatchObject({
      ok: false,
      pay: 'pay.destination_api_key_refused',
    });

    const owner = api(contextOf(w.child.userId));
    const chosen = await owner.merchant.payoutDestinations.setDefault({ merchantId: w.child.id, destinationId: w.savedId });
    expect(chosen).toMatchObject({ id: w.savedId, defaultFlag: 'default' });
    expect(await owner.merchant.payoutDestinations.remove({ merchantId: w.child.id, destinationId: w.savedId })).toEqual({ removed: true });
    expect((await bookRows(w.child.id)).map((r) => r.rail_id)).toEqual([RAIL]);
  });

  it('an admin on the team keeps the step-up change it had, and is refused the owner-only writes', async () => {
    const w = await world();
    const adminId = await member(w.child.id, 'admin', w.child.userId);
    const admin = api(contextOf(adminId));
    expect(await outcome(admin.merchant.payoutDestinations.setDefault({ merchantId: w.child.id, destinationId: w.savedId }))).toMatchObject(
      {
        ok: false,
        trpc: 'FORBIDDEN',
        pay: 'pay.destination_role_forbidden',
      },
    );
    expect(await outcome(admin.merchant.payoutDestinations.remove({ merchantId: w.child.id, destinationId: w.savedId }))).toMatchObject({
      ok: false,
      trpc: 'FORBIDDEN',
      pay: 'pay.destination_role_forbidden',
    });
    const staged = await admin.merchant.setPayoutDestination({
      merchantId: w.child.id,
      railId: RAIL,
      kind: 'crypto',
      ref: SWAP,
      stepUpApprovalId: 'step-up-ok',
    });
    expect(staged).toMatchObject({ status: 'pending', ref: SWAP });
  });
});
