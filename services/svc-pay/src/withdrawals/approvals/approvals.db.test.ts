import { payLedgerOver } from '../../ledger-client.js';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { BankApproverEligibilityPort, BankApproverEligibilityResult } from '@intafaced/contracts';
import { MemoryLedger, formatAmount, parseAmount as amt, userAvailable, withdrawalHoldAccount } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PayError } from '../../payment-service.js';
import { PayGuardRefusal } from '../../seams/guards.js';
import { PurchaseHoldError } from '../purchase-holds/errors.js';
import { WithdrawalQuoteError } from '../quotes/errors.js';
import { CardSandboxAdapter } from '../../rails/card-sandbox.js';
import { MemoryChain } from '../../rails/chain-port.js';
import { CryptoNativeAdapter } from '../../rails/crypto-native.js';
import { RailRegistry } from '../../rails/registry.js';
import { UserMoneyService } from '../../user-money-service.js';
import { SendOutDoor } from '../send-out/door.js';
import { assertWithdrawSignerPosture } from '../send-out/signer-posture.js';
import { WithdrawalApprovalError } from './errors.js';
import { createWithdrawalApprovalGuards } from './guard.js';
import { WithdrawalApprovalService, approvalMoneyOf, type WithdrawalApprovalMoney, type WithdrawalTerms } from './service.js';
import type { SetPolicyInput } from './schemas.js';

/** Multi-approval for withdrawals against a real Postgres and the reference ledger. TEST figures only. */
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_withdrawal_approvals_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const SECRET = 'svc-pay-withdrawal-approvals-secret-at-least-32';
const USER = '11111111-1111-4111-8111-111111111111';
const A1 = 'aaaaaaaa-0000-4000-8000-000000000001';
const A2 = 'aaaaaaaa-0000-4000-8000-000000000002';
const A3 = 'aaaaaaaa-0000-4000-8000-000000000003';
const TEAM = 'bbbbbbbb-0000-4000-8000-000000000001';
const OPERATOR = '99999999-9999-4999-8999-999999999999';
const DESTINATION = { kind: 'bank', ref: 'DE89370400440532013000' };

/** Who the bank would call eligible. Anyone not listed is not on the team. */
class FakeTeam implements BankApproverEligibilityPort {
  eligible = new Set([A1, A2, A3]);
  down = false;
  calls = 0;
  async check(input: { accountId: string; userId: string }): Promise<BankApproverEligibilityResult> {
    this.calls += 1;
    if (this.down) return { state: 'unavailable', code: 'bank.approver_eligibility_unavailable' };
    return this.eligible.has(input.userId) ? { state: 'eligible', role: 'checker' } : { state: 'not_a_member' };
  }
}

describe('multi-approval withdrawals (real Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db!: TestDatabase;
  let ledger: MemoryLedger;
  let money: UserMoneyService;
  let team: FakeTeam;
  let clock: Date;
  let executeFault: (() => Error | null) | null;
  let service: WithdrawalApprovalService;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  beforeEach(async () => {
    await db.sql`
      TRUNCATE pay.withdrawal_approval_events, pay.withdrawal_approval_decisions, pay.withdrawal_approval_requests,
               pay.withdrawals, pay.deposits RESTART IDENTITY CASCADE`;
    // The policy history is append-only by trigger, so each test uses its own asset-free user key instead of truncating.
    ledger = new MemoryLedger();
    const rails = new RailRegistry([new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 })]);
    money = new UserMoneyService(db.sql, payLedgerOver(ledger), rails, {
      operatorCreditRails: ['card-sandbox'],
      claimGuards: createWithdrawalApprovalGuards({ now: () => clock }),
    });
    await money.credit({
      userId: USER,
      assetId: 'USDT',
      amount: amt('100'),
      rail: 'card-sandbox',
      railRef: `psp_${Math.random()}`,
      creditedBy: OPERATOR,
    });
    team = new FakeTeam();
    clock = new Date();
    executeFault = null;
    const real = approvalMoneyOf(money);
    const moneyPort: WithdrawalApprovalMoney = {
      ...real,
      execute: async (t) => {
        const fault = executeFault?.();
        if (fault) throw fault;
        return real.execute(t);
      },
    };
    service = new WithdrawalApprovalService({ sql: db.sql, money: moneyPort, eligibility: team, now: () => clock });
  });

  const policy = (over: Partial<SetPolicyInput> = {}): SetPolicyInput => ({
    userId: USER,
    assetId: 'USDT',
    active: true,
    teamAccountId: TEAM,
    requiredApprovals: 2,
    threshold: '50',
    windowSeconds: 3600,
    expirySeconds: 600,
    holdAtSubmit: false,
    ...over,
  });
  const ask = (clientRef = 'w-1', amount = '60') => ({
    assetId: 'USDT',
    amount,
    railId: 'card-sandbox',
    destination: DESTINATION,
    clientRef,
  });
  const availableOf = async () => formatAmount((await ledger.balance(userAvailable(USER, 'USDT'))).amount);
  const holdOf = async (id: string, attempt = 0) =>
    formatAmount((await ledger.balance(withdrawalHoldAccount(USER, 'USDT', `${id}:${attempt}`))).amount);
  const rowOf = async (clientRef: string) => {
    const [r] = await db.sql<Array<{ id: string; status: string; failure_code: string | null }>>`
      SELECT id, status::text AS status, failure_code FROM pay.withdrawals WHERE user_id = ${USER} AND client_ref = ${clientRef}`;
    return r;
  };
  const txExists = async (key: string) => (await ledger.getTxByKey(key)) !== null;
  async function code(p: Promise<unknown>): Promise<string> {
    try {
      await p;
    } catch (e) {
      if (e instanceof WithdrawalApprovalError || e instanceof PayError) return e.code;
      throw e;
    }
    throw new Error('expected a refusal');
  }

  // ── policy ────────────────────────────────────────────────────────────────











  // ── the approvals ─────────────────────────────────────────────────────────





  // ── hold at submission ────────────────────────────────────────────────────







  // ── crash and refusal at dispatch ─────────────────────────────────────────


  async function settleCount(id: string): Promise<number> {
    return (await txExists(`withdraw.settle:${id}:0`)) ? 1 : 0;
  }



  // A refusal that is not a PayError (a guard, a purchase hold, a quote) is as final as one that is.
  it('a guard refusal at dispatch ends the request failed with its code and gives the held amount back once', async () => {
    await service.setPolicy('founder', policy({ holdAtSubmit: true }));
    const req = await service.propose(USER, ask());
    expect(await availableOf()).toBe('40');
    await service.approve(A1, req.id);
    executeFault = () => new PayGuardRefusal('pay.guard_withdrawal_limit_exceeded', 'refused');
    await expect(service.approve(A2, req.id)).rejects.toBeInstanceOf(PayGuardRefusal);
    const view = await service.get(USER, req.id);
    expect(view.status).toBe('failed');
    expect(view.failureCode).toBe('pay.guard_withdrawal_limit_exceeded');
    expect(await availableOf()).toBe('100');
    expect((await service.settleDue('system')).resumed).toBe(0);
    expect(await availableOf()).toBe('100');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('a quote or purchase-hold refusal at dispatch ends the request failed with its code and gives the hold back', async () => {
    await service.setPolicy('founder', policy({ holdAtSubmit: true }));
    const faults: Array<[string, string, () => Error]> = [
      ['q-1', 'withdrawal_quote.expired', () => new WithdrawalQuoteError('withdrawal_quote.expired', 'expired')],
      ['p-1', 'purchase_hold.ref_differs', () => new PurchaseHoldError('purchase_hold.ref_differs', 'differs')],
    ];
    for (const [ref, failureCode, fault] of faults) {
      const req = await service.propose(USER, ask(ref));
      expect(await availableOf()).toBe('40');
      await service.approve(A1, req.id);
      executeFault = fault;
      await expect(service.approve(A2, req.id)).rejects.toBeInstanceOf(Error);
      const view = await service.get(USER, req.id);
      expect(view.status).toBe('failed');
      expect(view.failureCode).toBe(failureCode);
      expect(await availableOf()).toBe('100');
    }
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  // The sweep reports a refusal with the same code the request records.
  it('a guard, quote or purchase-hold refusal in the sweep is reported with the code the request records', async () => {
    await service.setPolicy('founder', policy({ holdAtSubmit: true }));
    const faults: Array<[string, string, () => Error]> = [
      ['g-1', 'pay.guard_withdrawal_limit_exceeded', () => new PayGuardRefusal('pay.guard_withdrawal_limit_exceeded', 'refused')],
      ['q-1', 'withdrawal_quote.expired', () => new WithdrawalQuoteError('withdrawal_quote.expired', 'expired')],
      ['p-1', 'purchase_hold.ref_differs', () => new PurchaseHoldError('purchase_hold.ref_differs', 'differs')],
    ];
    for (const [ref, failureCode, fault] of faults) {
      const req = await service.propose(USER, ask(ref));
      await service.approve(A1, req.id);
      executeFault = () => new PayError('rail outcome unknown', 'pay.rail_outcome_unknown');
      await expect(code(service.approve(A2, req.id))).resolves.toBe('pay.rail_outcome_unknown');
      expect((await service.get(USER, req.id)).status).toBe('approved');
      executeFault = fault;
      expect(await service.settleDue('system')).toMatchObject({ resumed: 0, failures: [{ requestId: req.id, code: failureCode }] });
      const view = await service.get(USER, req.id);
      expect(view.status).toBe('failed');
      expect(view.failureCode).toBe(failureCode);
      expect(await availableOf()).toBe('100');
    }
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('an error that is no refusal leaves the request approved and the hold in place, so the sweep runs the same terms', async () => {
    await service.setPolicy('founder', policy({ holdAtSubmit: true }));
    const req = await service.propose(USER, ask());
    await service.approve(A1, req.id);
    executeFault = () => new Error('connection reset');
    await expect(service.approve(A2, req.id)).rejects.toThrow('connection reset');
    expect((await service.get(USER, req.id)).status).toBe('approved');
    expect(await availableOf()).toBe('40');
    executeFault = null;
    expect(await service.settleDue('system')).toMatchObject({ resumed: 1, failures: [] });
    expect((await service.get(USER, req.id)).status).toBe('executed');
    expect(await availableOf()).toBe('40');
  });



  // ── reads ─────────────────────────────────────────────────────────────────




  // ── a send out of the platform ────────────────────────────────────────────

  describe('under the send-out door as index.ts wires it', () => {
    const OUT_ADDRESS = '0x00000000000000000000000000000000000000aa';
    let sent: WithdrawalTerms[];
    let outService: WithdrawalApprovalService;

    beforeEach(() => {
      const sendOut = new SendOutDoor({
        signer: assertWithdrawSignerPosture({ APP_ENV: 'test', PAY_TEST_WITHDRAW_SIGNER_NETWORKS: 'base-sepolia' }),
        settleDepth: 2,
        destinations: { check: async () => ({ state: 'ready', destinationId: null, coolingOffEndsAt: null }) },
      });
      const cryptoRail = new CryptoNativeAdapter({ chain: new MemoryChain(), secret: SECRET, minConfirmations: 2, toleranceSeconds: 300 });
      const wired = new UserMoneyService(db.sql, payLedgerOver(ledger), new RailRegistry([cryptoRail]), {
        operatorCreditRails: [],
        sendOut,
        claimGuards: createWithdrawalApprovalGuards({ now: () => clock }),
      });
      sent = [];
      outService = new WithdrawalApprovalService({
        sql: db.sql,
        money: { ...approvalMoneyOf(wired), execute: async (t) => void sent.push(t) },
        eligibility: team,
        now: () => clock,
      });
    });

    const sendAsk = (over: Record<string, string> = {}) => ({
      ...ask('w-out'),
      railId: 'crypto-native',
      destination: { kind: 'crypto', ref: OUT_ADDRESS },
      networkId: 'base-sepolia',
      quoteRef: 'q:1',
      ...over,
    });

    it('a request naming its network and quote is accepted, and its approvals send exactly those', async () => {
      await outService.setPolicy('founder', policy());
      const req = await outService.propose(USER, sendAsk());
      expect(req.status).toBe('pending');
      // An approver reads the network the send goes out on before approving it.
      expect(req.networkId).toBe('base-sepolia');
      await expect(outService.get(A1, req.id)).resolves.toMatchObject({ networkId: 'base-sepolia' });
      await outService.approve(A1, req.id);
      expect(sent).toEqual([]);
      await outService.approve(A2, req.id);
      expect(sent).toEqual([
        expect.objectContaining({ clientRef: 'w-out', rail: 'crypto-native', networkId: 'base-sepolia', quoteRef: 'q:1' }),
      ]);
      // The same client reference on another network or quote is another withdrawal, never a retry of this one.
      await expect(code(outService.propose(USER, sendAsk({ networkId: 'ethereum' })))).resolves.toBe('withdrawal_approval.conflict');
      await expect(code(outService.propose(USER, sendAsk({ quoteRef: 'q:2' })))).resolves.toBe('withdrawal_approval.conflict');
    });

    it('a request naming no network, or no quote, is refused at submission and leaves no request', async () => {
      await outService.setPolicy('founder', policy());
      const { networkId: _n, ...noNetwork } = sendAsk();
      await expect(code(outService.propose(USER, noNetwork))).resolves.toBe('pay.wallet_withdraw_unavailable');
      const { quoteRef: _q, ...noQuote } = sendAsk();
      await expect(code(outService.propose(USER, noQuote))).rejects.toMatchObject({ code: 'withdrawal_quote.required' });
      const [n] = await db.sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM pay.withdrawal_approval_requests`;
      expect(n!.n).toBe(0);
    });
  });
});
