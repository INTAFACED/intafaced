import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, parseAmount as amt } from '@intafaced/ledger-client';
import type { Principal } from '@intafaced/auth';
import { PayService } from '../payment-service.js';
import { MerchantPayoutDestinationStore } from '../merchant-payout-destination.js';
import { RailRegistry } from '../rails/registry.js';
import { CardSandboxAdapter } from '../rails/card-sandbox.js';
import { CryptoNativeAdapter } from '../rails/crypto-native.js';
import { BankPayoutAbsentAdapter } from '../rails/bank-payout.js';
import { MemoryChain } from '../rails/chain-port.js';
import { REFERENCE_RAIL_ROUTING_PROFILES } from '../routing/decide.js';
import postgres from 'postgres';
import { composeGuards, FRESH, settleGuardRefusal } from '../seams/guards.js';
import { teamAccessPorts, type ControlAccessPorts } from './access.js';
import { ApprovalService, setBeforePayoutApprovalRequestLock } from './approvals.js';
import { ChangeService } from './changes.js';
import { createControlGuards } from './guards.js';
import { applyChange, DEST_A, DEST_B, FINANCE, FOUNDER_1, MAKER, migrations, openAdmin, OWNER_A, OWNER_B, principal, resetControl, SECRET, TEST_GLOBAL_RULE, TEST_TIER } from './control.testkit.js';
import { payLedgerOver } from '../ledger-client.js';

describe('payout maker-checker', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db!: TestDatabase;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let chain: MemoryChain;
  let rails: RailRegistry;
  let changes!: ChangeService;
  let pay!: PayService;
  let merchantId = '';
  let otherMerchantId = '';
  let clock = new Date();

  const team = (mid: () => string): ControlAccessPorts => ({
    canViewMerchant: async (p: Principal, m: string) =>
      (m === mid() && [OWNER_A, MAKER, FINANCE].includes(p.userId)) || (m === otherMerchantId && p.userId === OWNER_B),
    canApprovePayout: async (p: Principal, m: string) =>
      (m === mid() && [OWNER_A, FINANCE].includes(p.userId)) || (m === otherMerchantId && p.userId === OWNER_B),
  });
  let approvals!: ApprovalService;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
    changes = new ChangeService(sql);
  }, 120_000);

  beforeEach(async () => {
    await resetControl(sql);
    ledger = new MemoryLedger();
    chain = new MemoryChain();
    rails = new RailRegistry([
      new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 }),
      new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 }),
      new BankPayoutAbsentAdapter(),
    ]);
    clock = new Date();
    setBeforePayoutApprovalRequestLock(undefined);
    pay = new PayService(sql, payLedgerOver(ledger), rails, {
      payoutDestinations: new MerchantPayoutDestinationStore(sql),
      guards: composeGuards(createControlGuards({ sql, mode: 'required' })),
      checkoutRiskBand: 'low',
      routingProfiles: REFERENCE_RAIL_ROUTING_PROFILES.map((p) => ({ ...p })),
      linkDefaultTtlDays: 30,
      linkMaxTtlDays: 365,
      checkoutSessionTtlSeconds: 900,
      maxOpenSessionsPerLink: 25,
    });
    const a = await pay.createMerchant({ userId: OWNER_A, pricing: { feeBps: 0 } });
    const b = await pay.createMerchant({ userId: OWNER_B, pricing: { feeBps: 0 } });
    merchantId = a.id;
    otherMerchantId = b.id;
    await applyChange(changes, sql, { scope: 'tier', change: { kind: 'upsert_tier', tier: TEST_TIER } });
    await applyChange(changes, sql, {
      scope: 'pricing',
      change: { kind: 'set_pricing_layer', layer: 'global', scopeId: null, rules: [TEST_GLOBAL_RULE] },
    });
    for (const id of [merchantId, otherMerchantId]) {
      await applyChange(changes, sql, {
        scope: 'merchant',
        merchantId: id,
        change: { kind: 'set_tier', tierId: TEST_TIER.id, archetypeId: null },
      });
      await applyChange(changes, sql, {
        scope: 'merchant',
        merchantId: id,
        change: { kind: 'set_reserve', reserve: { rollingReserveBps: null, holdDays: null } },
      });
      await sql`INSERT INTO pay.merchant_payout_destinations (merchant_id, rail_id, kind, ref, verified, verified_at) VALUES (${id}, 'crypto-native', ${DEST_A.kind}, ${DEST_A.ref}, true, now())`;
    }
    approvals = new ApprovalService(sql, { access: team(() => merchantId), now: () => clock });
  }, 30_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  async function settled(mid: string, amounts: string[], window: string) {
    for (const amount of amounts) {
      const created = await pay.createPayment({
        requestId: randomUUID(),
        merchantId: mid,
        amount: amt(amount),
        assetId: 'USDT',
        method: 'crypto',
        railAdapter: 'crypto-native',
      });
      const address = await chain.acceptanceAddress(created.id, 'USDT');
      chain.credit({ address, assetId: 'USDT', amount: amt(amount), from: '0xbuyer', confirmations: 12 });
      await pay.authorize(created.id);
      await pay.capture(created.id);
    }
    return pay.settleWindow({
      merchantId: mid,
      window,
      assetId: 'USDT',
      from: new Date(Date.now() - 86_400_000),
      to: new Date(Date.now() + 86_400_000),
    });
  }
  const payout = (settlementId: string) => pay.payoutSettlement({ settlementId, railId: 'crypto-native' });
  const maker = () => principal(MAKER);
  const finance = () => principal(FINANCE);
  const decideInput = (a: { approvalId: string; payloadHash: string }, decision: 'approve' | 'reject' = 'approve') => ({
    approvalId: a.approvalId,
    decision,
    expectedPayloadHash: a.payloadHash,
    reason: 'checked the invoice',
  });
  const auditKinds = async (id: string) =>
    (await sql<Array<{ kind: string }>>`SELECT kind FROM pay.control_audit WHERE scope_id = ${id} ORDER BY seq`).map((r) => r.kind);



  it('required: no approval admits nothing; a consumed approval admitted one payout and cannot admit another', async () => {
    const s1 = await settled(merchantId, ['70'], 'w-once-1');
    await expect(payout(s1.id)).rejects.toMatchObject({ code: 'pay.approval_required' });
    expect(await sql`SELECT 1 FROM pay.payout_admissions WHERE settlement_id = ${s1.id}`).toHaveLength(0);
    expect(
      await sql`SELECT 1 FROM pay.control_audit WHERE kind = 'payout.approval_consumed' AND after->>'settlementId' = ${s1.id}`,
    ).toHaveLength(0);

    const req = await approvals.request(maker(), { merchantId, settlementId: s1.id, railId: 'crypto-native' });
    expect((await approvals.decide(finance(), decideInput(req))).status).toBe('approved');
    expect((await payout(s1.id)).status).toBe('paid_out');
    expect(await sql`SELECT 1 FROM pay.payout_admissions WHERE settlement_id = ${s1.id}`).toHaveLength(1);
    expect(
      await sql`SELECT 1 FROM pay.control_audit WHERE kind = 'payout.approval_consumed' AND scope_id = ${req.approvalId}`,
    ).toHaveLength(1);

    const s2 = await settled(merchantId, ['70'], 'w-once-2');
    await expect(payout(s2.id)).rejects.toMatchObject({ code: 'pay.approval_required' });
    expect(await sql`SELECT 1 FROM pay.payout_admissions WHERE settlement_id = ${s2.id}`).toHaveLength(0);
    expect((await sql`SELECT status FROM pay.control_payout_approvals WHERE id = ${req.approvalId}`)[0]!.status).toBe('consumed');
  });





  it('the approval is void if the destination changes after the request: deciding returns voided, and a payout to the new one is refused', async () => {
    const s = await settled(merchantId, ['60'], 'w-void');
    const req = await approvals.request(maker(), { merchantId, settlementId: s.id, railId: 'crypto-native' });
    await sql`UPDATE pay.merchant_payout_destinations SET ref = ${DEST_B.ref} WHERE merchant_id = ${merchantId}`;
    const decided = await approvals.decide(finance(), decideInput(req));
    expect(decided.status).toBe('voided');
    expect(await auditKinds(req.approvalId)).toContain('payout.approval_voided');
    await expect(payout(s.id)).rejects.toMatchObject({ code: 'pay.approval_required' });
  });

  it('naming a destination on payout is refused and does not void the approval of the stored destination', async () => {
    const s = await settled(merchantId, ['60'], 'w-void2');
    const req = await approvals.request(maker(), { merchantId, settlementId: s.id, railId: 'crypto-native' });
    expect((await approvals.decide(finance(), decideInput(req))).status).toBe('approved');
    await expect(pay.payoutSettlement({ settlementId: s.id, railId: 'crypto-native', destination: DEST_B })).rejects.toMatchObject({
      code: 'pay.payout_destination_not_allowed',
    });
    expect((await sql`SELECT status FROM pay.control_payout_approvals WHERE id = ${req.approvalId}`)[0]!.status).toBe('approved');
    expect(
      (await sql`SELECT ref FROM pay.merchant_payout_destinations WHERE merchant_id = ${merchantId} AND rail_id = 'crypto-native'`)[0]!.ref,
    ).toBe(DEST_A.ref);
    expect((await sql`SELECT 1 FROM pay.payout_admissions`).length).toBe(0);
    expect((await payout(s.id)).status).toBe('paid_out');
  });

  it('rejected, cancelled and expired approvals do not let a payout through', async () => {
    const s = await settled(merchantId, ['60'], 'w-nogo');
    const r1 = await approvals.request(maker(), { merchantId, settlementId: s.id, railId: 'crypto-native' });
    expect((await approvals.decide(finance(), decideInput(r1, 'reject'))).status).toBe('rejected');
    await expect(payout(s.id)).rejects.toMatchObject({ code: 'pay.approval_required' });

    const r2 = await approvals.request(maker(), { merchantId, settlementId: s.id, railId: 'crypto-native' });
    expect(r2.approvalId).not.toBe(r1.approvalId);
    expect((await approvals.cancel(maker(), { approvalId: r2.approvalId, reason: 'sent by mistake' })).status).toBe('voided');
    await expect(approvals.cancel(finance(), { approvalId: r2.approvalId, reason: 'not mine' })).rejects.toMatchObject({
      code: 'pay.approval_forbidden',
    });

    const r3 = await approvals.request(maker(), { merchantId, settlementId: s.id, railId: 'crypto-native' });
    expect((await approvals.decide(finance(), decideInput(r3))).status).toBe('approved');
    clock = new Date(Date.now() + (TEST_TIER.approvalTtlSeconds + 5) * 1000);
    const late = new PayService(sql, payLedgerOver(ledger), rails, {
      payoutDestinations: new MerchantPayoutDestinationStore(sql),
      guards: composeGuards(createControlGuards({ sql, mode: 'required', now: () => clock })),
      checkoutRiskBand: 'low',
      routingProfiles: REFERENCE_RAIL_ROUTING_PROFILES.map((p) => ({ ...p })),
      linkDefaultTtlDays: 30,
      linkMaxTtlDays: 365,
      checkoutSessionTtlSeconds: 900,
      maxOpenSessionsPerLink: 25,
    });
    await expect(late.payoutSettlement({ settlementId: s.id, railId: 'crypto-native' })).rejects.toMatchObject({
      code: 'pay.approval_required',
    });
    expect((await approvals.list(maker(), { merchantId, limit: 10, status: 'expired' })).items.map((a) => a.approvalId)).toContain(
      r3.approvalId,
    );
  });




  it('an expired founder-queue approval is not revealed and writes no destination audit', async () => {
    const cryptoSettlement = await settled(merchantId, ['80', '80'], 'w-reveal-expired');
    const req = await approvals.request(maker(), { merchantId, settlementId: cryptoSettlement.id, railId: 'crypto-native' });
    await approvals.decide(finance(), decideInput(req));
    await sql`UPDATE pay.control_payout_approvals SET expires_at = now() - interval '1 second' WHERE id = ${req.approvalId}`;

    await expect(approvals.founderDestination(FOUNDER_1, req.approvalId)).rejects.toMatchObject({ code: 'pay.approval_not_found' });
    expect(
      (await sql`SELECT 1 FROM pay.control_audit WHERE kind = 'payout.destination_read' AND scope_id = ${req.approvalId}`).length,
    ).toBe(0);

    await sql`UPDATE pay.control_payout_approvals SET expires_at = now() + interval '1 hour' WHERE id = ${req.approvalId}`;
    const revealed = await approvals.founderDestination(FOUNDER_1, req.approvalId);
    expect(revealed.destinationRef).toBe(DEST_A.ref);
    expect(
      (await sql`SELECT 1 FROM pay.control_audit WHERE kind = 'payout.destination_read' AND scope_id = ${req.approvalId}`).length,
    ).toBe(1);
  });


  describe('asking again after a same-payload request expires', () => {
    const ask = (settlementId: string) => approvals.request(maker(), { merchantId, settlementId, railId: 'crypto-native' });
    const advancePastTtl = () => {
      clock = new Date(clock.getTime() + (TEST_TIER.approvalTtlSeconds + 5) * 1000);
    };
    const rowsFor = (settlementId: string) =>
      sql<Array<{ id: string; status: string }>>`
        SELECT id, status FROM pay.control_payout_approvals WHERE settlement_id = ${settlementId} ORDER BY seq
      `;

    it('an expired pending request is settled and a fresh pending row is stored', async () => {
      const s = await settled(merchantId, ['60'], 'w-reask');
      const first = await ask(s.id);
      advancePastTtl();
      const again = await ask(s.id);
      expect(again.approvalId).not.toBe(first.approvalId);
      expect(again.status).toBe('pending');
      expect((await ask(s.id)).approvalId).toBe(again.approvalId);
      expect(await rowsFor(s.id)).toEqual([
        { id: first.approvalId, status: 'expired' },
        { id: again.approvalId, status: 'pending' },
      ]);
      const listed = (await approvals.list(maker(), { merchantId, limit: 20, status: 'expired' })).items.find(
        (item) => item.approvalId === first.approvalId,
      );
      expect(listed?.status).toBe('expired');
      expect(await auditKinds(first.approvalId)).toContain('payout.approval_expired');
      expect((await approvals.decide(finance(), decideInput(again))).status).toBe('approved');
      expect((await payout(s.id)).status).toBe('paid_out');
    });

    it('a live pending request returns the same row', async () => {
      const s = await settled(merchantId, ['60'], 'w-reask-live');
      const first = await ask(s.id);
      const again = await ask(s.id);
      expect(again.approvalId).toBe(first.approvalId);
      expect(again.status).toBe('pending');
      expect(await rowsFor(s.id)).toEqual([{ id: first.approvalId, status: 'pending' }]);
    });

    it('an approved request that has not expired returns the same row', async () => {
      const s = await settled(merchantId, ['60'], 'w-reask-approved');
      const first = await ask(s.id);
      expect((await approvals.decide(finance(), decideInput(first))).status).toBe('approved');
      const again = await ask(s.id);
      expect(again.approvalId).toBe(first.approvalId);
      expect(again.status).toBe('approved');
      expect(await rowsFor(s.id)).toEqual([{ id: first.approvalId, status: 'approved' }]);
    });

    it('an approved request that has expired is settled and a fresh pending row is stored', async () => {
      const s = await settled(merchantId, ['60'], 'w-reask-approved-expired');
      const first = await ask(s.id);
      expect((await approvals.decide(finance(), decideInput(first))).status).toBe('approved');
      advancePastTtl();
      const again = await ask(s.id);
      expect(again.approvalId).not.toBe(first.approvalId);
      expect(again.status).toBe('pending');
      expect(await rowsFor(s.id)).toEqual([
        { id: first.approvalId, status: 'expired' },
        { id: again.approvalId, status: 'pending' },
      ]);
    });

    it('two asks after expiry store one new pending row', async () => {
      const s = await settled(merchantId, ['60'], 'w-reask-race');
      const first = await ask(s.id);
      advancePastTtl();
      let arrived = 0;
      let open!: () => void;
      const bothArrived = new Promise<void>((resolve) => {
        open = resolve;
      });
      setBeforePayoutApprovalRequestLock(async () => {
        arrived += 1;
        if (arrived === 2) open();
        await bothArrived;
      });
      try {
        const [a, b] = await Promise.all([ask(s.id), ask(s.id)]);
        expect(arrived).toBe(2);
        expect(a.status).toBe('pending');
        expect(b.status).toBe('pending');
        expect(a.approvalId).toBe(b.approvalId);
        expect(a.approvalId).not.toBe(first.approvalId);
        expect(await rowsFor(s.id)).toEqual([
          { id: first.approvalId, status: 'expired' },
          { id: a.approvalId, status: 'pending' },
        ]);
      } finally {
        setBeforePayoutApprovalRequestLock(undefined);
      }
    }, 30_000);
  });

  it('J-merchant-02 #5: a request to an unverified or held destination is refused with its code and records no approval', async () => {
    const s = await settled(merchantId, ['60'], 'w-dest-state');
    await sql`UPDATE pay.merchant_payout_destinations SET verified = false, verified_at = NULL WHERE merchant_id = ${merchantId}`;
    await expect(approvals.request(maker(), { merchantId, settlementId: s.id, railId: 'crypto-native' })).rejects.toMatchObject({
      code: 'pay.payout_destination_unverified',
    });
    await sql`
      UPDATE pay.merchant_payout_destinations
         SET verified = false, verified_at = now(), activates_at = ${new Date(clock.getTime() + 3_600_000)}
       WHERE merchant_id = ${merchantId}
    `;
    await expect(approvals.request(maker(), { merchantId, settlementId: s.id, railId: 'crypto-native' })).rejects.toMatchObject({
      code: 'pay.payout_destination_held',
    });
    expect(await sql`SELECT id FROM pay.control_payout_approvals WHERE settlement_id = ${s.id}`).toHaveLength(0);
    await sql`UPDATE pay.merchant_payout_destinations SET activates_at = ${new Date(clock.getTime() - 1_000)} WHERE merchant_id = ${merchantId}`;
    expect((await approvals.request(maker(), { merchantId, settlementId: s.id, railId: 'crypto-native' })).status).toBe('pending');
  });
  describe('the finance role approves (W15 payout.approve), through the real team table', () => {
    const ADMIN = '55555555-5555-4555-8555-555555555555';
    const DEV = '66666666-6666-4666-8666-666666666666';
    const team2 = () => new ApprovalService(sql, { access: teamAccessPorts(sql), now: () => clock });
    const join = (mid: string, userId: string, role: string, status = 'active') =>
      sql`INSERT INTO pay.merchant_team_members (merchant_id, user_id, role, status, invited_by, activated_at)
          VALUES (${mid}, ${userId}, ${role}, ${status}, ${OWNER_A}, ${status === 'active' ? new Date() : null})`;

    it('an owner who asks cannot also approve, so a finance team member is the one who can; an owner-only wiring could never approve', async () => {
      const s = await settled(merchantId, ['60'], 'w-team');
      const svc = team2();
      const req = await svc.request(principal(OWNER_A), { merchantId, settlementId: s.id, railId: 'crypto-native' });
      await expect(svc.decide(principal(OWNER_A), decideInput(req))).rejects.toMatchObject({ code: 'pay.approval_self_approval' });
      await expect(svc.decide(principal(FINANCE), decideInput(req))).rejects.toMatchObject({ code: 'pay.approval_not_found' });
      await join(merchantId, FINANCE, 'finance');
      const done = await svc.decide(principal(FINANCE), decideInput(req));
      expect(done.status).toBe('approved');
      expect(done.checkerUserId).toBe(FINANCE);
      expect((await payout(s.id)).status).toBe('paid_out');
    });

    it("admin may approve; developer, viewer, an invited or removed finance member, and another merchant's finance member may not", async () => {
      const s = await settled(merchantId, ['60'], 'w-roles');
      const svc = team2();
      const req = await svc.request(principal(OWNER_A), { merchantId, settlementId: s.id, railId: 'crypto-native' });
      await join(merchantId, DEV, 'developer');
      await join(merchantId, MAKER, 'viewer');
      await join(merchantId, ADMIN, 'admin');
      await expect(svc.decide(principal(DEV), decideInput(req))).rejects.toMatchObject({ code: 'pay.approval_not_found' });
      await expect(svc.decide(principal(MAKER), decideInput(req))).rejects.toMatchObject({ code: 'pay.approval_not_found' });
      await expect(svc.list(principal(DEV), { merchantId, limit: 5 })).rejects.toMatchObject({ code: 'pay.merchant_not_found' });
      await join(otherMerchantId, FINANCE, 'finance');
      await expect(svc.decide(principal(FINANCE), decideInput(req))).rejects.toMatchObject({ code: 'pay.approval_not_found' });
      await sql`UPDATE pay.merchant_team_members SET status = 'removed', removed_at = now() WHERE user_id = ${FINANCE}`;
      await expect(svc.decide(principal(FINANCE), decideInput(req))).rejects.toMatchObject({ code: 'pay.approval_not_found' });
      const INVITED = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
      await join(merchantId, INVITED, 'finance', 'invited');
      await expect(svc.decide(principal(INVITED), decideInput(req))).rejects.toMatchObject({ code: 'pay.approval_not_found' });
      expect((await svc.decide(principal(ADMIN), decideInput(req))).status).toBe('approved');
    });

    it('a finance member may ask too (payout.request), so the maker and checker can both be team members', async () => {
      const s = await settled(merchantId, ['60'], 'w-finreq');
      const svc = team2();
      await join(merchantId, FINANCE, 'finance');
      await join(merchantId, ADMIN, 'admin');
      const req = await svc.request(principal(FINANCE), { merchantId, settlementId: s.id, railId: 'crypto-native' });
      await expect(svc.decide(principal(FINANCE), decideInput(req))).rejects.toMatchObject({ code: 'pay.approval_self_approval' });
      expect((await svc.decide(principal(ADMIN), decideInput(req))).status).toBe('approved');
    });
  });

  describe('a payout retry needs its own approval, and the stale-approval void runs after the transaction', () => {
    const guards = () => composeGuards(createControlGuards({ sql, mode: 'required' }));
    const admitCtx = (tx: unknown, settlementId: string, attempt: number, destination = DEST_A) => ({
      tx: tx as never,
      settlementId,
      merchantId,
      assetId: 'USDT',
      amount: amt('60'),
      railId: 'crypto-native',
      destination,
      attempt,
      replay: FRESH,
    });
    const usedPayout = async () =>
      (
        await sql<
          Array<{ used: string }>
        >`SELECT used FROM pay.control_cap_usage WHERE merchant_id = ${merchantId} AND cap_kind = 'daily_payout'`
      )[0]?.used;

    it('attempt 0 consumes the approval and counts 60 once; attempt 1 is refused until a new approval exists, and still counts nothing more', async () => {
      const s = await settled(merchantId, ['60'], 'w-retry');
      const req = await approvals.request(maker(), { merchantId, settlementId: s.id, railId: 'crypto-native' });
      await approvals.decide(finance(), decideInput(req));
      const g = guards();
      await sql.begin((tx) => g.beforePayoutAdmit(admitCtx(tx, s.id, 0)));
      expect(Number(await usedPayout())).toBe(60);
      await expect(sql.begin((tx) => g.beforePayoutAdmit(admitCtx(tx, s.id, 1)))).rejects.toMatchObject({ code: 'pay.approval_required' });
      expect(Number(await usedPayout())).toBe(60);
      const again = await approvals.request(maker(), { merchantId, settlementId: s.id, railId: 'crypto-native' });
      await approvals.decide(finance(), decideInput(again));
      await sql.begin((tx) => g.beforePayoutAdmit(admitCtx(tx, s.id, 1)));
      expect(Number(await usedPayout())).toBe(60);
    });

    it('the void is a follow-up of the refusal: it does not run inside the transaction, and runs on a pool of ONE connection once the transaction is over', async () => {
      const s = await settled(merchantId, ['60'], 'w-void-late');
      const req = await approvals.request(maker(), { merchantId, settlementId: s.id, railId: 'crypto-native' });
      await approvals.decide(finance(), decideInput(req));
      const single = postgres(db.url, { max: 1, onnotice: () => undefined });
      try {
        const g = composeGuards(createControlGuards({ sql: single, mode: 'required' }));
        const refusal = await single
          .begin((tx) => g.beforePayoutAdmit(admitCtx(tx, s.id, 0, DEST_B)))
          .then(
            () => null,
            (e: unknown) => e,
          );
        expect(refusal).toMatchObject({ code: 'pay.approval_required' });
        expect((await sql`SELECT status FROM pay.control_payout_approvals WHERE id = ${req.approvalId}`)[0]!.status).toBe('approved');
        await settleGuardRefusal(refusal);
        expect((await sql`SELECT status FROM pay.control_payout_approvals WHERE id = ${req.approvalId}`)[0]!.status).toBe('voided');
        expect(await auditKinds(req.approvalId)).toContain('payout.approval_voided');
        await settleGuardRefusal(refusal);
      } finally {
        await single.end({ timeout: 5 });
      }
    }, 20_000);

    it('a follow-up that fails changes nothing about the refusal', async () => {
      const dead = postgres(db.url, { max: 1, onnotice: () => undefined });
      const s = await settled(merchantId, ['60'], 'w-void-dead');
      const req = await approvals.request(maker(), { merchantId, settlementId: s.id, railId: 'crypto-native' });
      await approvals.decide(finance(), decideInput(req));
      const g = composeGuards(createControlGuards({ sql: dead, mode: 'required' }));
      const refusal = await sql
        .begin((tx) => g.beforePayoutAdmit(admitCtx(tx, s.id, 0, DEST_B)))
        .then(
          () => null,
          (e: unknown) => e,
        );
      await dead.end({ timeout: 5 });
      expect(refusal).toMatchObject({ code: 'pay.approval_required' });
      await expect(settleGuardRefusal(refusal)).resolves.toBeUndefined();
    });
  });
});
