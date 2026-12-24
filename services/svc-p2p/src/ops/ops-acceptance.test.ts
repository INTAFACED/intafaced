import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { parseAmount } from '@intafaced/ledger-client';
import { actionApprovalSchema } from '@intafaced/contracts/action-approval';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import type { Principal } from '@intafaced/auth';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionApprovalConsumeError, disputeResolvePayloadHash, type ActionApprovalConsumer } from '../action-approval-consume.js';
import { InstrumentService } from '../instrument-service.js';
import { ANY_COUNTRY } from '../instruments.js';
import { OpsReads } from './ops-reads.js';
import { P2pService } from '../p2p-service.js';
import { createP2pRouter } from '../router.js';
import { testDeals } from '../testing/contract-deals.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', '..', 'drizzle'))
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(here, '..', '..', 'drizzle', file), 'utf8'));

const MAKER = '11111111-1111-4111-8111-111111111111';
const TAKER = '22222222-2222-4222-8222-222222222222';
const MODERATOR = '44444444-4444-4444-8444-444444444444';
const APPROVER = '55555555-5555-4555-8555-555555555555';
const ASSET = 'USDT';
const SEALED = 'SEALED-ACCT-991773';
const SECRET = 'p2p-ops-edge-secret-long-enough-ok';

describe('svc-p2p operator desk', () => {
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let p2p!: P2pService;
  let instruments!: InstrumentService;
  const deals = testDeals(() => p2p);

  beforeAll(async () => {
    vi.stubEnv('INTAFACED_SANCTIONS_REGIONS', 'none');
    vi.stubEnv('INTAFACED_SANCTIONS_LIST_SOURCE', 'test-fixture:p2p-ops');
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'false');
    const url = process.env.TEST_DATABASE_URL?.trim();
    if (!url) throw new Error('TEST_DATABASE_URL is unset');
    db = await createTestDatabase({ service: 'p2p', url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await db!.truncateAll();
    instruments = new InstrumentService(sql);
    p2p = new P2pService(sql, new MemoryEventBus('svc-p2p'), {
      instruments,
      feeBps: 100,
      deadlines: {
        escrowSeconds: 120,
        paymentSeconds: 900,
        releaseSeconds: 1800,
        disputeSeconds: 604_800,
        escalationRecheckSeconds: 3_600,
      },
    });
    await instruments.registerMethodSchema({
      methodId: 'sepa',
      country: ANY_COUNTRY,
      label: 'Test rail',
      fields: [{ key: 'account_reference', label: 'Account reference', required: true }],
    });
    for (const ownerId of [MAKER, TAKER]) {
      await instruments.createInstrument({
        ownerId,
        methodId: 'sepa',
        country: 'DE',
        fiatCurrency: 'USD',
        label: 'sepa',
        details: { account_reference: `${SEALED}-${ownerId}` },
        instrumentId: crypto.randomUUID(),
      });
    }
  });

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  function sign(scopes: string[], userId: string) {
    const edge = createEdgeContext({ secret: SECRET, serviceName: 'svc-p2p' });
    const principal = {
      sub: userId,
      userId,
      sid: '66666666-6666-4666-8666-666666666666',
      scopes,
      tier: 'basic',
      mfa: true,
      expiresAt: new Date('2099-01-01T00:00:00Z'),
    } as Principal;
    const raw = encodePrincipal(principal);
    return edge({
      headers: {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
        'x-intafaced-region': 'DE',
      },
      id: 'req-ops',
    });
  }

  function desk(options: { disputeResolveRequiresApproval?: boolean; approvals?: ActionApprovalConsumer } = {}) {
    return createP2pRouter(p2p, instruments, undefined, {
      moderatorUserIds: [MODERATOR],
      opsReads: new OpsReads(sql),
      contractEscrow: deals.setting(ASSET),
      ...(options.approvals ? { approvals: options.approvals } : {}),
      ...(options.disputeResolveRequiresApproval ? { disputeResolveRequiresApproval: true } : {}),
    });
  }

  async function sell() {
    return p2p.createOffer({
      makerId: MAKER,
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'USD',
      priceType: 'fixed',
      price: parseAmount('1'),
      minAmt: parseAmount('10'),
      maxAmt: parseAmount('100'),
      totalAmt: parseAmount('400'),
      methods: ['sepa'],
    });
  }

  async function take(offerId: string) {
    return deals.take({
      offerId,
      takerId: TAKER,
      amount: parseAmount('20'),
      method: 'sepa',
      tradeId: crypto.randomUUID(),
    });
  }

  it('refuses ops reads without admin:compliance, including a trade party', async () => {
    const offer = await sell();
    await take(offer.id);
    const caller = desk().createCaller(sign(['p2p:read', 'p2p:write'], TAKER));
    await expect(caller.ops.offers({ status: 'active', limit: 10 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.ops.trades({ status: 'escrowed', limit: 10 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.ops.counts()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.ops.disputeRate24h()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('with the flag on, refuses a ruling that has no valid approval and leaves escrow where it is', async () => {
    const offer = await sell();
    const trade = await take(offer.id);
    await deals.paid(trade.id);
    const dispute = await deals.disputed(trade.id, TAKER);
    const caller = desk({ disputeResolveRequiresApproval: true }).createCaller(sign(['p2p:read', 'admin:compliance'], MODERATOR));
    await expect(caller.disputes.resolve({ tradeId: trade.id, resolution: 'release', notes: 'paid' })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: expect.stringContaining('p2p.dispute_resolve_no_four_eyes'),
    });
    const [row] = await sql<Array<{ status: string; four_eyes: boolean | null; trade_status: string }>>`
      SELECT d.status, d.four_eyes, t.status AS trade_status
        FROM p2p.p2p_disputes d JOIN p2p.p2p_trades t ON t.id = d.trade_id
       WHERE d.id = ${dispute.id}
    `;
    expect(row).toMatchObject({ status: 'open', four_eyes: null, trade_status: 'disputed' });
  });

  it('consumes one matching approval and refuses a second use or a different ruling', async () => {
    const offer = await sell();
    const trade = await take(offer.id);
    await deals.paid(trade.id);
    const dispute = await deals.disputed(trade.id, TAKER);
    const other = await take(offer.id);
    await deals.paid(other.id);
    const otherDispute = await deals.disputed(other.id, TAKER);

    let used = 0;
    const hash = disputeResolvePayloadHash({ disputeId: dispute.id, winner: 'buyer', note: 'paid' });
    const approvals: ActionApprovalConsumer = {
      async consume(input) {
        if (input.approvalId !== 'appr-ops-1') {
          throw new ActionApprovalConsumeError('approval not found', 'action_approval.missing');
        }
        if (used > 0) throw new ActionApprovalConsumeError('approval already consumed', 'action_approval.consume_failed');
        if (
          input.payloadHash !== hash ||
          input.targetId !== dispute.id ||
          input.targetService !== 'svc-p2p' ||
          input.operationId !== 'op-ops-1'
        ) {
          throw new ActionApprovalConsumeError('payload hash does not match the approved action', 'action_approval.consume_failed');
        }
        used += 1;
        return actionApprovalSchema.parse({
          approvalId: 'appr-ops-1',
          actionType: 'p2p.dispute_resolve',
          targetService: 'svc-p2p',
          targetId: dispute.id,
          expectedVersion: '1',
          payloadHash: hash,
          requesterId: MODERATOR,
          approverId: APPROVER,
          policyVersion: 'v1',
          createdAt: '2026-10-18T00:00:00.000Z',
          expiresAt: '2026-10-18T01:00:00.000Z',
          status: 'CONSUMED',
          operationId: 'op-ops-1',
        });
      },
    };
    const caller = desk({ disputeResolveRequiresApproval: true, approvals }).createCaller(
      sign(['p2p:read', 'admin:compliance'], MODERATOR),
    );
    await expect(
      caller.disputes.resolve({
        tradeId: trade.id,
        resolution: 'release',
        notes: 'different',
        approvalId: 'appr-ops-1',
        operationId: 'op-ops-1',
      }),
    ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', message: expect.stringContaining('p2p.dispute_resolve_approval_mismatch') });
    expect(used).toBe(0);
    const [open] = await sql<Array<{ status: string }>>`SELECT status FROM p2p.p2p_disputes WHERE id = ${dispute.id}`;
    expect(open!.status).toBe('open');

    const resolved = await caller.disputes.resolve({
      tradeId: trade.id,
      resolution: 'release',
      notes: 'paid',
      approvalId: 'appr-ops-1',
      operationId: 'op-ops-1',
    });
    expect(resolved.status).toBe('disputed');
    expect((await deals.released(trade.id)).status).toBe('released');
    expect(used).toBe(1);
    const [ruled] = await sql<Array<{ four_eyes: boolean }>>`SELECT four_eyes FROM p2p.p2p_disputes WHERE id = ${dispute.id}`;
    expect(ruled!.four_eyes).toBe(true);

    await expect(
      caller.disputes.resolve({
        tradeId: other.id,
        resolution: 'release',
        notes: 'paid',
        approvalId: 'appr-ops-1',
        operationId: 'op-ops-1',
      }),
    ).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('p2p.dispute_resolve_approval_consumed') });
    const [otherRow] = await sql<Array<{ status: string; trade_status: string }>>`
      SELECT d.status, t.status AS trade_status
        FROM p2p.p2p_disputes d JOIN p2p.p2p_trades t ON t.id = d.trade_id
       WHERE d.id = ${otherDispute.id}
    `;
    expect(otherRow).toMatchObject({ status: 'open', trade_status: 'disputed' });
  });
});
