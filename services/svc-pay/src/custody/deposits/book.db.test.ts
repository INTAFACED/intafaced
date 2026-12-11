import { payLedgerOver } from '../../ledger-client.js';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LedgerError,
  MemoryLedger,
  parseAmount,
  recipes,
  stampPostAttempts,
  userAvailable,
  type MemoryLedgerBook,
} from '@intafaced/ledger-client';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { NetworkState } from '../../registries/policy.js';
import { UserMoneyService } from '../../user-money-service.js';
import { RailRegistry } from '../../rails/registry.js';
import { CryptoNativeAdapter } from '../../rails/crypto-native.js';
import { MemoryChain } from '../../rails/chain-port.js';
import { CustodyDepositBook } from './book.js';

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
    .withDatabase('intafaced_custody_deposits_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const SECRET = 'svc-pay-custody-deposit-secret-at-least-32-chars';
const ALICE = '11111111-1111-4111-8111-111111111111';

const network = (over: Partial<NetworkState> = {}): NetworkState =>
  ({
    networkId: 'ethereum',
    displayName: 'Ethereum',
    assetCodes: ['USDT'],
    confirmationsRequired: 12,
    enabled: true,
    feeEstimateSource: 'fixed',
    feeEstimateAmount: '1',
    ...over,
  }) as NetworkState;

const ADDRESS = '0x00000000000000000000000000000000000000a1';
const TX = '0xAbC0000000000000000000000000000000000000000000000000000000000001';

describe('custody deposit record (real Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db!: TestDatabase;
  let networks: NetworkState[] = [];
  let ledger!: MemoryLedger;
  let failPost = false;
  const logs: Array<{ msg: string; extra?: Record<string, unknown> }> = [];

  const book = () =>
    new CustodyDepositBook({
      sql: db.sql,
      postDeposit: async (input) => {
        if (failPost) throw new Error('ledger timeout');
        const { networkId, txHash, outputIndex, ...rest } = input;
        return ledger.post(recipes.deposit({ ...rest, rail: 'crypto-native', railRef: `${networkId}:${txHash}:${outputIndex}` }));
      },
      registries: { listRoutableNetworks: async () => networks },
      log: (msg, extra) => logs.push({ msg, extra }),
    });
  const seen = (over: Partial<Parameters<CustodyDepositBook['receive']>[0]> = {}) => ({
    address: ADDRESS,
    txHash: TX,
    outputIndex: 0,
    assetId: 'USDT',
    amount: parseAmount('25'),
    confirmations: 12,
    ...over,
  });
  const balance = async () => (await ledger.balance(userAvailable(ALICE, 'USDT'))).amount;
  const posts = () => ledger.journal().filter((t) => t.reason === 'deposit.credited');
  async function setting(minimum = '10') {
    await db.sql`
      INSERT INTO pay.custody_deposit_settings (asset_id, network_id, label, minimum_deposit, estimated_arrival_minutes, set_by)
      VALUES ('USDT', 'ethereum', 'Ethereum', ${minimum}, 5, 'test-profile')`;
  }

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
    networks = [network()];
    ledger = new MemoryLedger();
    failPost = false;
    logs.length = 0;
    await db.sql`TRUNCATE pay.custody_deposit_travel_rule_events, pay.custody_deposit_travel_rule, pay.travel_rule_inbound_rule_events, pay.custody_deposits, pay.custody_deposit_settings, pay.custody_deposit_addresses, pay.custody_deposit_reorgs`;
    await db.sql`INSERT INTO pay.custody_deposit_addresses (user_id, asset_id, network_id, address) VALUES (${ALICE}, 'USDT', 'ethereum', ${ADDRESS})`;
    await setting();
    await db.sql`INSERT INTO pay.travel_rule_inbound_rule_events (asset_id, applies, threshold, fields, reason, set_by) VALUES ('USDT', false, NULL, '[]', 'TEST rule off', 'test-profile')`;
  }, 30_000);
















  describe('a transfer the chain takes back (W-deposit-06)', () => {
    let failReverse = false;
    let postAttempts = 1;
    let refuseReverse: LedgerError | null = null;
    const counted = (): MemoryLedgerBook =>
      new Proxy(ledger, {
        get(target, prop) {
          if (prop === 'post') {
            return async (request: Parameters<MemoryLedger['post']>[0]) => {
              try {
                if (refuseReverse && request.reason === 'deposit.reversed') throw refuseReverse;
                return await target.post(request);
              } catch (err) {
                stampPostAttempts(err, postAttempts);
                throw err;
              }
            };
          }
          const value = Reflect.get(target, prop, target) as unknown;
          return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
        },
      });
    const engines = () =>
      new UserMoneyService(
        db.sql,
        payLedgerOver(counted()),
        new RailRegistry([
          new CryptoNativeAdapter({ chain: new MemoryChain(), secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 }),
        ]),
        { operatorCreditRails: [] },
      );
    const reorging = (wired = true) => {
      const money = engines();
      return new CustodyDepositBook({
        sql: db.sql,
        postDeposit: (input) => money.postCustodyDeposit(input),
        ...(wired
          ? {
              reverseDeposit: async (input: Parameters<UserMoneyService['reverseCustodyDeposit']>[0]) => {
                if (failReverse) throw new Error('ledger timeout');
                return money.reverseCustodyDeposit(input);
              },
            }
          : {}),
        registries: { listRoutableNetworks: async () => networks },
        log: (msg, extra) => logs.push({ msg, extra }),
      });
    };
    const reorg = (over: Partial<{ address: string; txHash: string; outputIndex: number }> = {}) => ({
      address: ADDRESS,
      txHash: TX,
      outputIndex: 0,
      ...over,
    });
    const reversals = () => ledger.journal().filter((t) => t.reason === 'deposit.reversed');
    const row = async () =>
      (
        await db.sql<Array<{ status: string; reason: string | null; ledger_tx_id: string | null; reversal_ledger_tx_id: string | null }>>`
          SELECT status, reason, ledger_tx_id, reversal_ledger_tx_id FROM pay.custody_deposits`
      )[0]!;
    async function spend(amount: string) {
      await ledger.post(
        recipes.withdrawHold({
          userId: ALICE,
          assetId: 'USDT',
          amount: parseAmount(amount),
          rail: 'crypto-native',
          withdrawalId: `test-spend-${amount}`,
        }),
      );
    }
    const attemptedAgo = (minutes: number) =>
      db.sql`UPDATE pay.custody_deposits SET reversal_attempted_at = now() - make_interval(mins => ${minutes})
              WHERE reversal_started_at IS NOT NULL`;
    beforeEach(() => {
      failReverse = false;
      postAttempts = 1;
      refuseReverse = null;
    });

    it('a credited deposit is reversed once: one depositReverse under its business key, the balance drops by the amount once', async () => {
      const b = reorging();
      await b.receive(seen());
      expect(await balance()).toBe(parseAmount('25'));
      const outcomes = await Promise.all(Array.from({ length: 3 }, () => b.reverse(reorg())));
      expect(
        outcomes.filter((o) => o.state === 'recorded' && o.status === 'reversed' && o.reason === 'chain_reorg').length,
      ).toBeGreaterThanOrEqual(1);
      for (const o of outcomes) {
        expect([
          { state: 'recorded', status: 'reversed', reason: 'chain_reorg' },
          { state: 'recorded', status: 'needs_review', reason: 'chain_reorg' },
        ]).toContainEqual(o);
      }
      await reorging().reverse(reorg({ txHash: TX.toLowerCase() }));
      expect(reversals()).toHaveLength(1);
      expect(reversals()[0]!.idempotencyKey).toBe(`deposit.reverse:crypto-native:ethereum:${TX.toLowerCase()}:0`);
      expect(await balance()).toBe(0n);
      const after = await row();
      expect(after).toMatchObject({ status: 'reversed', reason: 'chain_reorg' });
      expect(after.ledger_tx_id).toBe(posts()[0]!.id);
      expect(after.reversal_ledger_tx_id).toBe(reversals()[0]!.id);
    });








    it('a ledger failure leaves the reversal started and the row no longer credited; the next pass finishes it, once', async () => {
      const b = reorging();
      await b.receive(seen());
      failReverse = true;
      await expect(b.reverse(reorg())).rejects.toThrow('ledger timeout');
      expect(await db.sql`SELECT status, reason, reversal_started_at IS NOT NULL AS started FROM pay.custody_deposits`).toEqual([
        { status: 'needs_review', reason: 'chain_reorg', started: true },
      ]);
      expect(await b.receive(seen())).toMatchObject({ status: 'needs_review' });
      failReverse = false;
      await reorging().settleOpen();
      expect(await row()).toMatchObject({ status: 'needs_review', reason: 'chain_reorg' });
      expect(reversals()).toHaveLength(0);
      await attemptedAgo(8);
      await reorging().settleOpen();
      expect(await row()).toMatchObject({ status: 'reversed', reason: 'chain_reorg' });
      await reorging().reverse(reorg());
      expect(reversals()).toHaveLength(1);
      expect(await balance()).toBe(0n);
    });

    it('a crash after the reversal posted and before the flip finds the first reversal and flips once', async () => {
      const b = reorging();
      await b.receive(seen());
      await engines().reverseCustodyDeposit({
        userId: ALICE,
        assetId: 'USDT',
        amount: parseAmount('25'),
        networkId: 'ethereum',
        txHash: TX.toLowerCase(),
        outputIndex: 0,
        again: false,
      });
      await db.sql`UPDATE pay.custody_deposits
                      SET reversal_started_at = now(), reversal_attempted_at = now(), status = 'needs_review', reason = 'chain_reorg'`;
      expect(await reorging().reverse(reorg())).toMatchObject({ status: 'needs_review', reason: 'chain_reorg' });
      await attemptedAgo(8);
      expect(await reorging().reverse(reorg())).toMatchObject({ status: 'reversed' });
      expect(reversals()).toHaveLength(1);
      expect(await balance()).toBe(0n);
      expect((await row()).reversal_ledger_tx_id).toBe(reversals()[0]!.id);
    });

    it('a refusal after a retried post proves nothing: the reversal stays started, and after the bound the key is read back first', async () => {
      const b = reorging();
      await b.receive(seen());
      await spend('20');
      logs.length = 0;
      postAttempts = 2;
      expect(await b.reverse(reorg())).toEqual({ state: 'recorded', status: 'needs_review', reason: 'chain_reorg' });
      expect(await db.sql`SELECT reversal_started_at IS NOT NULL AS started FROM pay.custody_deposits`).toEqual([{ started: true }]);
      expect(logs.map((l) => l.msg)).toEqual(['custody deposit reversal unsure: a retried post was refused; left started']);
      postAttempts = 1;
      await b.settleOpen();
      expect(await row()).toMatchObject({ status: 'needs_review', reason: 'chain_reorg' });
      await attemptedAgo(8);
      await b.settleOpen();
      expect(await row()).toMatchObject({ status: 'needs_review', reason: 'reversal_unfunded' });
      expect(reversals()).toHaveLength(0);
      expect(await balance()).toBe(parseAmount('5'));
      expect(logs.some((l) => l.extra?.alert === true)).toBe(true);
    });

    it('a first post refused under a ledger freeze is logged as waiting on the freeze, never as a refused retry (#13971)', async () => {
      const b = reorging();
      await b.receive(seen());
      logs.length = 0;
      refuseReverse = new LedgerError('account frozen', 'ledger.frozen');
      expect(await b.reverse(reorg())).toEqual({ state: 'recorded', status: 'needs_review', reason: 'chain_reorg' });
      expect(await db.sql`SELECT reversal_started_at IS NOT NULL AS started FROM pay.custody_deposits`).toEqual([{ started: true }]);
      expect(logs.map((l) => l.msg)).toEqual([
        'custody deposit reversal waits: the ledger refused it under a freeze; nothing posted, left started',
      ]);
      expect(logs.some((l) => l.extra?.alert === true)).toBe(false);
      await db.sql`UPDATE pay.custody_deposits SET reversal_started_at = now() - make_interval(mins => 22) WHERE reversal_started_at IS NOT NULL`;
      await attemptedAgo(8);
      logs.length = 0;
      await b.settleOpen();
      expect(logs.filter((l) => l.extra?.alert === true).map((l) => l.msg)).toEqual([
        'custody deposit reversal still waiting on a ledger freeze after several rounds: nothing posted',
      ]);
      refuseReverse = null;
      await attemptedAgo(8);
      await b.settleOpen();
      expect(await row()).toMatchObject({ status: 'reversed', reason: 'chain_reorg' });
      expect(reversals()).toHaveLength(1);
      expect(await balance()).toBe(0n);
    });

    it('a first post the ledger refuses as a bad entry alerts at once, and a refused retry of the same is only unsure (#13971)', async () => {
      const b = reorging();
      await b.receive(seen());
      logs.length = 0;
      refuseReverse = new LedgerError('bad entry', 'ledger.invalid_entry');
      expect(await b.reverse(reorg())).toMatchObject({ status: 'needs_review', reason: 'chain_reorg' });
      expect(logs.filter((l) => l.extra?.alert === true).map((l) => l.msg)).toEqual([
        'custody deposit reversal refused by the ledger: nothing posted, and it will be refused again; left started',
      ]);
      postAttempts = 2;
      await attemptedAgo(8);
      logs.length = 0;
      await b.settleOpen();
      expect(logs.map((l) => l.msg)).toEqual(['custody deposit reversal unsure: a retried post was refused; left started']);
      expect(reversals()).toHaveLength(0);
      expect(await balance()).toBe(parseAmount('25'));
    });


    it('a retried post that did commit is found by the read-back after the bound and flipped once', async () => {
      const b = reorging();
      await b.receive(seen());
      const money = engines();
      const book2 = new CustodyDepositBook({
        sql: db.sql,
        postDeposit: (input) => money.postCustodyDeposit(input),
        reverseDeposit: async (input) => {
          await money.reverseCustodyDeposit(input);
          return { state: 'unsure', why: 'retried' };
        },
        registries: { listRoutableNetworks: async () => networks },
      });
      expect(await book2.reverse(reorg())).toMatchObject({ status: 'needs_review', reason: 'chain_reorg' });
      await attemptedAgo(8);
      expect(await reorging().reverse(reorg())).toMatchObject({ status: 'reversed', reason: 'chain_reorg' });
      expect(reversals()).toHaveLength(1);
      expect((await row()).reversal_ledger_tx_id).toBe(reversals()[0]!.id);
      expect(await balance()).toBe(0n);
    });




  });

});
