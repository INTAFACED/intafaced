import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import type { BankInternalWithdrawalInput, BankInternalWithdrawalResult } from '@intafaced/contracts/bank-internal-withdrawal';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, parseAmount as amt } from '@intafaced/ledger-client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { payLedgerOver } from '../ledger-client.js';
import type { PayService } from '../payment-service.js';
import { CardSandboxAdapter } from '../rails/card-sandbox.js';
import { RailRegistry } from '../rails/registry.js';
import { createPayRouter } from '../router.js';
import { UserMoneyService } from '../user-money-service.js';

const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_withdrawal_internal_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const SECRET = 'svc-pay-withdrawal-internal-secret-at-least-32';
const USER = '11111111-1111-4111-8111-111111111111';
const FRIEND = '22222222-2222-4222-8222-222222222222';
const OWN = '0x00000000000000000000000000000000000000A1';
const THEIRS = '0x00000000000000000000000000000000000000B2';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-pay' });

/** The bank's half: it posts each transfer id once, and can lose its answer after posting or refuse. */
class TestBank {
  readonly asked: BankInternalWithdrawalInput[] = [];
  readonly posted = new Map<string, BankInternalWithdrawalInput>();
  next: 'answer' | 'lose' | 'refuse' = 'answer';

  settle = async (input: BankInternalWithdrawalInput): Promise<BankInternalWithdrawalResult> => {
    this.asked.push(input);
    const mode = this.next;
    this.next = 'answer';
    if (mode === 'refuse') return { state: 'refused', code: 'bank.insufficient_funds' };
    this.posted.set(input.transferId, this.posted.get(input.transferId) ?? input);
    if (mode === 'lose') return { state: 'unknown', code: 'bank.internal_withdrawal_unknown' };
    return { state: 'posted', transferId: input.transferId, ledgerTxId: `tx:${input.transferId}` };
  };
}

describe('a withdrawal to an address on the platform (real Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db!: TestDatabase;
  let ledger: MemoryLedger;
  let bank: TestBank;
  let money: UserMoneyService;
  let rails: RailRegistry;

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
    await db.sql`TRUNCATE pay.withdrawals, pay.custody_deposit_addresses RESTART IDENTITY CASCADE`;
    await db.sql`
      INSERT INTO pay.custody_deposit_addresses (user_id, asset_id, network_id, address)
      VALUES (${USER}, 'USDT', 'ethereum', ${OWN}), (${FRIEND}, 'USDT', 'ethereum', ${THEIRS})`;
    ledger = new MemoryLedger();
    bank = new TestBank();
    rails = new RailRegistry([new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 })]);
    money = new UserMoneyService(db.sql, payLedgerOver(ledger), rails, { operatorCreditRails: [], internalSettlement: bank });
  });

  const send = (o: { ref?: string; clientRef?: string; amount?: string } = {}) =>
    money.withdrawInternal({
      userId: USER,
      assetId: 'USDT',
      amount: amt(o.amount ?? '5'),
      destination: { kind: 'crypto', ref: o.ref ?? THEIRS },
      clientRef: o.clientRef ?? 'w-1',
    });
  const rows = () =>
    db.sql<Array<{ id: string; status: string; rail_ref: string | null; failure_code: string | null }>>`
      SELECT id, status, rail_ref, failure_code FROM pay.withdrawals ORDER BY created_at`;

  function api() {
    const raw = encodePrincipal({
      sub: USER,
      userId: USER,
      sid: '33333333-3333-4333-8333-333333333333',
      scopes: ['trade:withdraw'],
      tier: 'full',
      mfa: true,
      expiresAt: new Date(Date.now() + 60_000),
    } as Principal);
    const signed = edgeContext({
      headers: {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
        'x-intafaced-region': 'DE',
      },
      id: 'req-internal',
    });
    return createPayRouter({} as PayService, rails, money, null).createCaller(signed);
  }

  // Catches: a person withdraws to their own platform address, whichever rail the request names, and money leaves them.
  it('refuses a send to yourself on every rail, and claims and asks nothing', async () => {
    for (const railId of ['internal', 'card-sandbox']) {
      await expect(
        api().withdrawal.create({
          assetId: 'USDT',
          amount: '5',
          railId,
          destination: { kind: 'crypto', ref: OWN.toLowerCase() },
          clientRef: `w-self-${railId}`,
        }),
        railId,
      ).rejects.toMatchObject({ cause: { code: 'pay.withdrawal_self_send' } });
    }
    expect(await rows()).toEqual([]);
    expect(bank.asked).toEqual([]);
    expect(ledger.journal()).toEqual([]);
  });

  it('sends the exact amount to the address owner, once, and says so', async () => {
    const sent = await send();

    expect(bank.asked).toEqual([{ transferId: `withdraw:${sent.id}`, fromUserId: USER, toUserId: FRIEND, assetId: 'USDT', amount: '5' }]);
    expect(sent).toMatchObject({ status: 'sent', railRef: `tx:withdraw:${sent.id}` });
    expect(await rows()).toEqual([{ id: sent.id, status: 'sent', rail_ref: `tx:withdraw:${sent.id}`, failure_code: null }]);
  });

  // Catches: the bank's answer is lost after it moved the money, and the retry pays the friend a second time.
  it('a retry after a lost answer finishes the same transfer', async () => {
    bank.next = 'lose';
    await expect(send()).rejects.toMatchObject({ code: 'pay.rail_outcome_unknown' });
    const [claimed] = await rows();
    expect(claimed).toMatchObject({ status: 'pending', rail_ref: null });

    const again = await send();
    const replay = await send();

    expect(again).toMatchObject({ id: claimed!.id, status: 'sent' });
    expect(replay).toMatchObject({ id: claimed!.id, status: 'sent', railRef: again.railRef });
    expect(bank.asked.map((a) => a.transferId)).toEqual([`withdraw:${claimed!.id}`, `withdraw:${claimed!.id}`]);
    expect(await rows()).toHaveLength(1);
  });

  it('a refusal by the bank marks the withdrawal failed, and the same reference may try again', async () => {
    bank.next = 'refuse';
    await expect(send()).rejects.toMatchObject({ code: 'pay.internal_settlement_refused' });
    const [failed] = await rows();
    expect(failed).toMatchObject({ status: 'failed', failure_code: 'bank.insufficient_funds', rail_ref: null });
    expect(bank.posted.size).toBe(0);

    expect(await send()).toMatchObject({ id: failed!.id, status: 'sent' });
    expect(bank.posted.size).toBe(1);
  });

  it('refuses the same reference with other terms, and an address nobody here owns', async () => {
    await send();
    await expect(send({ amount: '6' })).rejects.toMatchObject({ code: 'pay.withdrawal_conflict' });
    await expect(send({ clientRef: 'w-2', ref: '0x00000000000000000000000000000000000000c3' })).rejects.toMatchObject({
      code: 'pay.internal_destination_external',
    });
    expect(await rows()).toHaveLength(1);
    expect(bank.posted.size).toBe(1);
  });

  // The invariant: whatever the bank answers and however often the person asks, one withdrawal is one transfer.
  it('one withdrawal settles at most once, for its own amount and person', async () => {
    const answers = ['lose', 'refuse', 'answer', 'lose', 'answer', 'refuse'] as const;
    for (const [i, answer] of answers.entries()) {
      bank.next = answer;
      const clientRef = `w-${i % 3}`;
      const amount = String((i % 3) + 1);
      await Promise.allSettled([send({ clientRef, amount }), send({ clientRef, amount }), send({ clientRef, amount })]);
    }
    for (const i of [0, 1, 2]) await send({ clientRef: `w-${i}`, amount: String(i + 1) });
    const all = await rows();
    expect(all).toHaveLength(3);
    expect(all.map((r) => r.status)).toEqual(['sent', 'sent', 'sent']);
    expect([...bank.posted.keys()].sort()).toEqual(all.map((r) => `withdraw:${r.id}`).sort());
    expect([...bank.posted.values()].map((p) => p.amount).sort()).toEqual(['1', '2', '3']);
    expect(new Set([...bank.posted.values()].map((p) => `${p.fromUserId}>${p.toUserId}`))).toEqual(new Set([`${USER}>${FRIEND}`]));
  });
});
