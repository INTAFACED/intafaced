import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import type { ActionApproval, ActionApprovalConsumeInput, Context, IdentityOperationDecisionPort } from '@intafaced/contracts';
import { customerStepUpPayloadHash } from '@intafaced/contracts/customer-step-up';
import type { Principal } from '@intafaced/auth';
import {
  MemoryLedger,
  formatAmount,
  houseFees,
  merchantClearing,
  merchantFeeReceivableAccount,
  partnerFeeReceivableAccount,
  parseAmount as amt,
  recipes,
  type PostRequest,
} from '@intafaced/ledger-client';
import { HDKey } from 'viem/accounts';
import { keccak256, toBytes } from 'viem';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPublicClient, createWalletClient, defineChain, http, parseEther, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { describeError, recordInfraProbe } from '@intafaced/db';
import { ActionApprovalConsumeError, type ActionApprovalConsumer } from '../action-approval-consume.js';
import { memoryPayoutDestinations } from '../merchant-payout-destination.js';
import { PayService } from '../payment-service.js';
import { truncatePayForTest } from '../payment-events-test-reset.js';
import { BankTransferSandboxAdapter } from '../rails/bank-transfer-sandbox.js';
import { CardSandboxAdapter } from '../rails/card-sandbox.js';
import { MemoryChain } from '../rails/chain-port.js';
import { CryptoNativeAdapter } from '../rails/crypto-native.js';
import { MemoryBroadcastStore } from '../rails/broadcast-store.js';
import { CryptoChainWatcher } from '../rails/chain-watcher.js';
import { EvmLiveChain } from '../rails/evm-chain.js';
import { defaultChainFor } from '../rails/posture.js';
import { RailRegistry } from '../rails/registry.js';
import { REFERENCE_RAIL_ROUTING_PROFILES } from '../routing/decide.js';
import type { MerchantCaller } from '../merchant-ops/roles.js';
import { readExtendedPublicKey, receivingAddress } from './keys.js';
import { outsideFundsOf } from './outside-funds.js';
import { createReceivingWalletRouter } from './router.js';
import { PAY_RECEIVING_WALLET_STEP_UP, ReceivingWallets, allocateReceivingAddress, type ReceivingWalletsOptions } from './wallet.js';
import { payLedgerOver } from '../ledger-client.js';
import { composeGuards, type PayGuards } from '../seams/guards.js';

/**
 * J-merchant-04 on the launch money model (OWNER 226): with the custodial layer off, a payer's crypto at hosted checkout
 * goes straight to an address of the business's own wallet, a bank transfer goes to the acquiring partner, and our
 * ledger records only our own fee on the payment, once, under the payment's key. TEST keys, TEST amounts, a TEST fee.
 */
const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const SECRET = 'svc-pay-own-wallet-secret-at-least-32-chars';
const OWNER = '11111111-1111-4111-8111-111111111111';
const ADMIN = '22222222-2222-4222-8222-222222222222';
const SESSION_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_SESSION_ID = '44444444-4444-4444-8444-444444444444';
/** TEST fee, never a real value: 2.5%. */
const FEE_BPS = 250;
/** Our TEST fee rate with the TEST bank: deliberately not the business's price, so a fee booked at the wrong one shows. */
const PARTNER_FEE_BPS = 100;
/** A TEST wallet's account key (m/44'/60'/0'), from a public seed: it holds nothing anywhere. */
const ACCOUNT = HDKey.fromMasterSeed(toBytes(keccak256(toBytes('intafaced TEST merchant receiving wallet')))).derive("m/44'/60'/0'");
const XPUB = ACCOUNT.publicExtendedKey;
const PROFILES = REFERENCE_RAIL_ROUTING_PROFILES.map((p) =>
  p.railId === 'crypto-native' || p.railId === 'bank-transfer-sandbox' ? { ...p, successRate: '0.9' } : { ...p },
);

/** A throwaway local node (anvil), as `evm-chain.live.test.ts` reaches it; absent, the one live case is skipped and journalled. */
const LIVE_RPC = process.env.PAY_CRYPTO_RPC_URL ?? process.env.PROTOCOL_RPC_URL ?? 'http://127.0.0.1:8545';
const LIVE_CHAIN_ID = Number(process.env.PAY_CRYPTO_CHAIN_ID ?? process.env.PROTOCOL_CHAIN_ID ?? 31337);
const LIVE_NODE = defineChain({
  id: LIVE_CHAIN_ID,
  name: 'pay-anvil',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [LIVE_RPC] } },
});
async function liveNodeReachable(): Promise<boolean> {
  let reason = '';
  try {
    const node = createPublicClient({ chain: LIVE_NODE, transport: http(LIVE_RPC, { timeout: 2_000, retryCount: 0 }) });
    const version = (await node.request({ method: 'web3_clientVersion' } as never)) as string;
    if ((await node.getChainId()) === LIVE_CHAIN_ID && /anvil|hardhat/i.test(version)) {
      recordInfraProbe({ dependency: 'evm-chain', outcome: 'ran', target: LIVE_RPC });
      return true;
    }
    reason = `not a throwaway node at chain id ${LIVE_CHAIN_ID}: ${version}`;
  } catch (err) {
    reason = describeError(err);
  }
  if (process.env.REQUIRE_PAY_EVM === '1') {
    recordInfraProbe({ dependency: 'evm-chain', outcome: 'required-failed', target: LIVE_RPC, reason });
    throw new Error(`REQUIRE_PAY_EVM=1 but no throwaway chain at ${LIVE_RPC}: ${reason}`);
  }
  recordInfraProbe({ dependency: 'evm-chain', outcome: 'skipped', target: LIVE_RPC, reason });
  return false;
}
const liveNode = await liveNodeReachable();

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_own_wallet_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

describe('launch money model: hosted checkout pays the business, our ledger records only our fee', { timeout: 30_000 }, () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let chain: MemoryChain;
  let bank: BankTransferSandboxAdapter;
  let card: CardSandboxAdapter;
  let posts: PostRequest[];
  let approvals: ReturnType<typeof createStepUpBook>;
  let clockNow: Date;

  function createStepUpBook() {
    const issued = new Map<string, { userId: string; sessionId: string; payloadHash: string; targetId: string; consumed: boolean }>();
    return {
      mint(input: {
        userId: string;
        sessionId: string;
        merchantId: string;
        family?: 'evm';
        extendedPublicKey: string;
        targetId?: string;
      }): string {
        const id = crypto.randomUUID();
        const targetId = input.targetId ?? PAY_RECEIVING_WALLET_STEP_UP;
        const payloadHash = customerStepUpPayloadHash(targetId, {
          actor: input.userId,
          merchantId: input.merchantId,
          family: input.family ?? 'evm',
          extendedPublicKey: input.extendedPublicKey,
        });
        issued.set(id, { userId: input.userId, sessionId: input.sessionId, payloadHash, targetId, consumed: false });
        return id;
      },
      isConsumed(id: string): boolean {
        return issued.get(id)?.consumed === true;
      },
      consumer: {
        async consume(input: ActionApprovalConsumeInput): Promise<ActionApproval> {
          const row = issued.get(input.approvalId);
          if (
            !row ||
            row.consumed ||
            row.userId !== input.principalUserId ||
            row.sessionId !== input.principalSessionId ||
            row.payloadHash !== input.payloadHash ||
            row.targetId !== input.targetId ||
            input.targetService !== 'svc-pay'
          ) {
            throw new ActionApprovalConsumeError('step-up approval rejected', 'action_approval.consume_failed');
          }
          row.consumed = true;
          return {
            approvalId: input.approvalId,
            actionType: row.targetId,
            targetService: 'svc-pay',
            targetId: row.targetId,
            expectedVersion: '1',
            payloadHash: row.payloadHash,
            requesterId: row.userId,
            approverId: row.userId,
            policyVersion: '1',
            createdAt: clockNow.toISOString(),
            expiresAt: new Date(clockNow.getTime() + 300_000).toISOString(),
            status: 'CONSUMED',
            operationId: input.operationId,
            kind: 'same_person',
          };
        },
      } satisfies ActionApprovalConsumer,
    };
  }

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  beforeEach(async () => {
    await truncatePayForTest(
      sql,
      'pay',
      `TRUNCATE pay.merchant_notifications, pay.merchant_team_members, pay.merchant_receive_addresses, pay.merchant_receiving_wallets,
                pay.checkout_sessions, pay.payment_links, pay.settlements, pay.payment_events, pay.payments, pay.payment_profiles,
                pay.merchants RESTART IDENTITY CASCADE`,
    );
    clockNow = new Date();
    approvals = createStepUpBook();
    ledger = new MemoryLedger();
    posts = [];
    const realPost = ledger.post.bind(ledger);
    ledger.post = async (request: PostRequest) => {
      posts.push(request);
      return realPost(request);
    };
    chain = new MemoryChain();
    bank = new BankTransferSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
    card = new CardSandboxAdapter({ secret: SECRET, toleranceSeconds: 300 });
  });

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  const service = (
    over: {
      custodyLayer?: 'on' | 'off';
      defaultFeeBps?: number | null;
      partnerFeeBps?: Readonly<Record<string, number>>;
      identityOperationAdmission?: IdentityOperationDecisionPort;
      guards?: PayGuards;
      crypto?: CryptoNativeAdapter;
    } = {},
  ) =>
    new PayService(
      sql,
      payLedgerOver(ledger),
      new RailRegistry([
        over.crypto ?? new CryptoNativeAdapter({ chain, secret: SECRET, minConfirmations: 6, toleranceSeconds: 300 }),
        bank,
        card,
      ]),
      {
        custodyLayer: over.custodyLayer ?? 'off',
        defaultFeeBps: over.defaultFeeBps ?? null,
        partnerFeeBps: over.partnerFeeBps ?? { 'bank-transfer-sandbox': PARTNER_FEE_BPS, 'card-sandbox': PARTNER_FEE_BPS },
        identityOperationAdmission: over.identityOperationAdmission,
        ...(over.guards ? { guards: over.guards } : {}),
        payoutDestinations: memoryPayoutDestinations(),
        checkoutRails: [
          { railId: 'crypto-native', method: 'crypto' },
          { railId: 'bank-transfer-sandbox', method: 'bank_transfer' },
        ],
        checkoutRiskBand: 'low',
        routingProfiles: PROFILES,
        payerNameMatchRule: 'exact_normalised',
        checkoutSessionTtlSeconds: 900,
        maxOpenSessionsPerLink: 25,
        linkDefaultTtlDays: 30,
        linkMaxTtlDays: 365,
      },
    );

  const ownerOf = (merchantId: string, patch: Partial<MerchantCaller> = {}): MerchantCaller => ({
    merchantId,
    userId: OWNER,
    sessionId: SESSION_ID,
    role: 'owner',
    viaApiKey: false,
    interactive: true,
    ...patch,
  });

  const walletsOf = (options: ReceivingWalletsOptions = {}) =>
    new ReceivingWallets(sql, {
      approvals: approvals.consumer,
      holdSeconds: 60,
      clock: () => clockNow,
      ...options,
    });

  /** A business on a TEST fee, or, with `blankFee`, one whose own price was never set (a pricing row with no fee). */
  async function business(pay: PayService, options: { blankFee?: boolean } = {}) {
    const m = await pay.createMerchant({ userId: OWNER, pricing: { feeBps: FEE_BPS } });
    if (options.blankFee) await sql`UPDATE pay.merchants SET pricing = '{}'::jsonb WHERE id = ${m.id}`;
    return m;
  }

  async function setWallet(
    merchantId: string,
    key = XPUB,
    opts: {
      confirm?: boolean;
      stepUpApprovalId?: string | null;
      holdSeconds?: number | null;
      caller?: MerchantCaller;
      requestId?: string;
      expectedVersion?: number;
    } = {},
  ) {
    const caller = opts.caller ?? ownerOf(merchantId);
    const wallets = walletsOf({ holdSeconds: 'holdSeconds' in opts ? opts.holdSeconds : 60 });
    const stepUpApprovalId =
      'stepUpApprovalId' in opts
        ? opts.stepUpApprovalId
        : opts.confirm === false
          ? undefined
          : approvals.mint({
              userId: caller.userId,
              sessionId: caller.sessionId ?? SESSION_ID,
              merchantId,
              extendedPublicKey: key.trim(),
            });
    return wallets.save(caller, {
      requestId: opts.requestId ?? crypto.randomUUID(),
      expectedVersion: opts.expectedVersion ?? (await wallets.get(caller)).version,
      family: 'evm',
      extendedPublicKey: key,
      ...(stepUpApprovalId !== undefined ? { stepUpApprovalId } : {}),
    });
  }

  /** Another payment, in our custody, captured into the same business's pooled clearing: the money a wrong debit would take. */
  const otherPlatformCapture = (merchantId: string, assetId: string, amount: string) =>
    recipes.paymentCapture({
      paymentId: '00000000-0000-4000-8000-0000000000ff',
      merchantId,
      assetId,
      amount: amt(amount),
      rail: 'crypto-native',
      railRef: '0xtest-other-platform-payment',
    });

  /** The payment a hosted checkout session opened, as svc-pay holds it. */
  const paymentOf = async (sessionToken: string) =>
    (
      await sql<Array<{ id: string; custody: string; status: string }>>`
        SELECT p.id, p.custody, p.status::text AS status
          FROM pay.checkout_sessions s JOIN pay.payments p ON p.id = s.payment_id
         WHERE s.token_prefix = ${sessionToken.slice(0, 10)} ORDER BY s.created_at DESC LIMIT 1`
    )[0]!;

  it('a business with no receiving wallet cannot take crypto: refused before anything is written', async () => {
    const pay = service();
    const m = await business(pay);
    const link = await pay.createPaymentLink({ merchantId: m.id, label: 'TEST no wallet', amount: amt('25'), currency: 'USDT' });
    await expect(pay.openCheckoutSession({ linkToken: link.token, geoCountry: 'DE', method: 'crypto' })).rejects.toMatchObject({
      code: 'pay.receiving_wallet_unset',
    });
    expect(await sql`SELECT id FROM pay.payments`).toHaveLength(0);
    expect(await sql`SELECT id FROM pay.checkout_sessions`).toHaveLength(0);
  });

  it('a blank fee refuses with a typed error before the payer is shown where to pay', async () => {
    const pay = service({ defaultFeeBps: null });
    const m = await business(pay, { blankFee: true });
    await setWallet(m.id);
    const link = await pay.createPaymentLink({ merchantId: m.id, label: 'TEST no fee', amount: amt('25'), currency: 'USDT' });
    await expect(pay.openCheckoutSession({ linkToken: link.token, geoCountry: 'DE', method: 'crypto' })).rejects.toMatchObject({
      code: 'pay.fee_bps_unset',
    });
    expect(await sql`SELECT id FROM pay.payments`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM pay.merchant_receive_addresses`).toHaveLength(0);
  });

  it('a private key is refused and never stored; a key that does not read is refused', async () => {
    const pay = service();
    const m = await business(pay);
    await expect(setWallet(m.id, ACCOUNT.privateExtendedKey)).rejects.toMatchObject({ code: 'pay.receiving_wallet_private_key' });
    await expect(setWallet(m.id, `${XPUB.slice(0, -1)}${XPUB.endsWith('a') ? 'b' : 'a'}`)).rejects.toMatchObject({
      code: 'pay.receiving_wallet_invalid',
    });
    expect(await sql`SELECT 1 FROM pay.merchant_receiving_wallets`).toHaveLength(0);
  });

  it('pays in two transfers to the business’s own address; our ledger records only our fee, once, under the payment', async () => {
    const pay = service();
    const m = await business(pay);
    const saved = await setWallet(m.id);
    expect(saved.wallet.firstAddress).toBe(receivingAddress(readExtendedPublicKey(XPUB), 0));

    const link = await pay.createPaymentLink({ merchantId: m.id, label: 'TEST invoice', amount: amt('100'), currency: 'USDT' });
    const { session, sessionToken } = await pay.openCheckoutSession({ linkToken: link.token, geoCountry: 'DE', method: 'crypto' });
    const address = session.instruction!.reference;
    // The address the payer is shown is the business's own, at the next index of its key: nobody here holds its key.
    expect(address).toBe(receivingAddress(readExtendedPublicKey(XPUB), 0));
    const payment = await paymentOf(sessionToken);
    expect(payment.custody).toBe('merchant_wallet');
    // A second payment gets the next address of the same wallet, never the same one.
    const second = await pay.openCheckoutSession({ linkToken: link.token, geoCountry: 'DE', method: 'crypto' });
    expect(second.session.instruction!.reference).toBe(receivingAddress(readExtendedPublicKey(XPUB), 1));

    // TEST 60 of TEST 100 arrives and is final: not paid, nothing posted, and the chain's figures say so.
    chain.creditAnother({ address, assetId: 'USDT', amount: amt('60'), confirmations: 12, txHash: '0xpart1' });
    expect((await pay.authorize(payment.id)).status).toBe('created');
    expect(posts).toHaveLength(0);
    let funds = await outsideFundsOf(sql, ownerOf(m.id));
    expect(funds.rows).toEqual([
      expect.objectContaining({ assetId: 'USDT', holder: 'own_wallet', source: 'chain', clearing: '0', available: '60', payments: 1 }),
    ]);

    // The rest is sent and is still confirming: clearing, as the chain reports it.
    chain.creditAnother({ address, assetId: 'USDT', amount: amt('40'), confirmations: 2, txHash: '0xpart2' });
    expect((await pay.authorize(payment.id)).status).toBe('created');
    funds = await outsideFundsOf(sql, ownerOf(m.id));
    expect(funds.rows[0]).toMatchObject({ clearing: '40', available: '60' });

    // Final: the payment completes once, and only our fee is booked: 2.5% of 100, owed by the business.
    chain.setConfirmations(address, 12, '0xpart2');
    expect((await pay.authorize(payment.id)).status).toBe('authorized');
    expect((await pay.capture(payment.id)).status).toBe('captured');
    expect((await pay.capture(payment.id)).status).toBe('captured');
    expect(posts.map((p) => p.idempotencyKey)).toEqual([`merchant-fee:earned:pay:${payment.id}`]);
    expect(posts[0]!.reason).toBe('merchant_fee.earned');
    expect(formatAmount((await ledger.balance(houseFees('pay', 'USDT'))).amount)).toBe('2.5');
    expect(formatAmount((await ledger.balance(merchantFeeReceivableAccount('pay', m.id, 'USDT'))).amount)).toBe('-2.5');
    // The payer's money never entered our book.
    expect(formatAmount((await ledger.balance(merchantClearing(m.id, 'USDT'))).amount)).toBe('0');
    funds = await outsideFundsOf(sql, ownerOf(m.id));
    expect(funds.rows[0]).toMatchObject({ clearing: '0', available: '100', payments: 1 });

    // Nothing here settles or refunds it: the money is in the business's own wallet.
    await expect(
      pay.settleWindow({ merchantId: m.id, window: 'w-test', assetId: 'USDT', from: new Date(0), to: new Date(Date.now() + 60_000) }),
    ).rejects.toMatchObject({ code: 'pay.nothing_to_settle' });
    expect(posts.filter((p) => p.idempotencyKey.startsWith('settlement:'))).toHaveLength(0);
    await expect(pay.refund(payment.id, amt('10'), { refundId: 'r-test' })).rejects.toMatchObject({
      code: 'pay.payment_not_in_our_custody',
    });
    expect(posts).toHaveLength(1);

    // Nor charges it back: clearing is pooled per business, so a debit here would take another payment's money.
    await ledger.post(otherPlatformCapture(m.id, 'USDT', '100'));
    await expect(
      pay.openChargeback({ disputeId: 'dp-test-wallet', paymentId: payment.id, merchantId: m.id, amount: '100', assetId: 'USDT' }),
    ).rejects.toMatchObject({ code: 'pay.payment_not_in_our_custody' });
    expect(posts.filter((p) => p.idempotencyKey.includes('dp-test-wallet'))).toHaveLength(0);
    expect(formatAmount((await ledger.balance(merchantClearing(m.id, 'USDT'))).amount)).toBe('100');
  });

  it.skipIf(!liveNode)(
    'on a real node, the watch-only chain production builds with custody off: the watcher’s signed delivery captures the payment and books only our fee',
    async () => {
      const live = defaultChainFor(
        {
          APP_ENV: 'prod',
          LEDGER_CUSTODY_LAYER: 'off',
          PAY_CRYPTO_RPC_URL: LIVE_RPC,
          PAY_CRYPTO_CHAIN_ID: String(LIVE_CHAIN_ID),
          PAY_CRYPTO_ASSETS: 'ETH:native',
          PAY_MIN_CONFIRMATIONS: '1',
        },
        new MemoryBroadcastStore(),
      );
      if (!(live instanceof EvmLiveChain)) throw new Error('expected a live chain');
      const pay = service({ crypto: new CryptoNativeAdapter({ chain: live, secret: SECRET, minConfirmations: 1, toleranceSeconds: 300 }) });
      const m = await business(pay);
      // A fresh TEST wallet each run, so a shared node's older funds are never this payment's.
      const key = HDKey.fromMasterSeed(crypto.getRandomValues(new Uint8Array(32))).derive("m/44'/60'/0'").publicExtendedKey;
      await setWallet(m.id, key);
      const created = await pay.createPayment({
        merchantId: m.id,
        amount: amt('0.05'),
        assetId: 'ETH',
        method: 'crypto',
        railAdapter: 'crypto-native',
      });
      const address = receivingAddress(readExtendedPublicKey(key), 0);
      expect(await pay.authorize(created.id)).toMatchObject({ status: 'created', railRef: address });

      const node = createPublicClient({ chain: LIVE_NODE, transport: http(LIVE_RPC) });
      const payer = privateKeyToAccount(generatePrivateKey());
      await node.request({ method: 'anvil_setBalance', params: [payer.address, toHex(10n ** 18n)] } as never);
      const hash = await createWalletClient({ account: payer, chain: LIVE_NODE, transport: http(LIVE_RPC) }).sendTransaction({
        account: payer,
        to: address,
        value: parseEther('0.05'),
        chain: LIVE_NODE,
      });
      const receipt = await node.waitForTransactionReceipt({ hash });
      await node.request({ method: 'evm_mine', params: [] } as never);
      live.resetScan(receipt.blockNumber);

      // The watcher svc-pay runs, delivering to svc-pay's own webhook door.
      const watcher = new CryptoChainWatcher({
        chain: live,
        secret: SECRET,
        webhookUrl: 'http://127.0.0.1/webhooks/crypto-native',
        fetchImpl: async (_url, init) => {
          await pay.handleWebhook('crypto-native', {
            headers: Object.fromEntries(new Headers(init?.headers).entries()),
            body: String(init?.body),
          });
          return new Response(null, { status: 200 });
        },
      });
      await vi.waitFor(async () => expect(await watcher.tick()).toBe(1), { timeout: 15_000, interval: 500 });

      const [row] = await sql<Array<{ status: string; custody: string }>>`
        SELECT status::text AS status, custody FROM pay.payments WHERE id = ${created.id}`;
      expect(row).toEqual({ status: 'captured', custody: 'merchant_wallet' });
      expect(posts.map((p) => p.idempotencyKey)).toEqual([`merchant-fee:earned:pay:${created.id}`]);
      expect(formatAmount((await ledger.balance(houseFees('pay', 'ETH'))).amount)).toBe('0.00125');
      expect(formatAmount((await ledger.balance(merchantClearing(m.id, 'ETH'))).amount)).toBe('0');
    },
  );

  it('shows final own-wallet funds before capture', async () => {
    const pay = service();
    const merchant = await business(pay);
    await setWallet(merchant.id);
    const link = await pay.createPaymentLink({ merchantId: merchant.id, label: 'TEST', amount: amt('100'), currency: 'USDT' });
    const { session, sessionToken } = await pay.openCheckoutSession({ linkToken: link.token, geoCountry: 'DE', method: 'crypto' });
    chain.creditAnother({
      address: session.instruction!.reference,
      assetId: 'USDT',
      amount: amt('100'),
      confirmations: 12,
      txHash: '0xconfirmed',
    });
    const payment = await paymentOf(sessionToken);
    expect((await pay.authorize(payment.id)).status).toBe('authorized');
    expect((await outsideFundsOf(sql, ownerOf(merchant.id))).rows).toEqual([
      expect.objectContaining({ holder: 'own_wallet', clearing: '0', available: '100', payments: 1 }),
    ]);
  });

  it('with the custodial layer on, the same checkout is the custodial one, unchanged', async () => {
    const pay = service({ custodyLayer: 'on' });
    const m = await business(pay);
    const link = await pay.createPaymentLink({ merchantId: m.id, label: 'TEST custodial', amount: amt('25'), currency: 'USDT' });
    const { session, sessionToken } = await pay.openCheckoutSession({ linkToken: link.token, geoCountry: 'DE', method: 'crypto' });
    const payment = await paymentOf(sessionToken);
    expect(payment.custody).toBe('platform');
    expect(session.instruction!.reference).toBe(await chain.acceptanceAddress(payment.id, 'USDT'));
  });

  it('a bank transfer goes to the partner: our fee, at our rate with the partner, is owed by the partner, once, and the payer’s money is not booked', async () => {
    const pay = service();
    const m = await business(pay);
    const link = await pay.createPaymentLink({ merchantId: m.id, label: 'TEST bank', amount: amt('30'), currency: 'EUR' });
    const { session, sessionToken } = await pay.openCheckoutSession({
      linkToken: link.token,
      geoCountry: 'DE',
      method: 'bank_transfer',
      payerName: 'Grace Hopper',
    });
    const ref = session.instruction!.reference;
    const payment = await paymentOf(sessionToken);
    expect(payment.custody).toBe('partner');
    // The TEST partner bank books the transfer and reports it, signed, as its webhook does; a resend changes nothing.
    const delivery = bank.signWebhook({ type: 'captured', assetId: 'EUR', id: 'bt-test-1', ref, amount: '30', payerName: 'Grace Hopper' });
    bank.receive(bank.verifyWebhook(delivery));
    await pay.handleWebhook(bank.id, delivery);
    await pay.handleWebhook(bank.id, delivery);
    expect((await paymentOf(sessionToken)).status).toBe('captured');
    expect(posts.map((p) => p.idempotencyKey)).toEqual([`partner-fee:earned:bank-transfer-sandbox:${payment.id}`]);
    // 1% of 30, our rate with the partner, not the business's 2.5%.
    expect(formatAmount((await ledger.balance(partnerFeeReceivableAccount('bank-transfer-sandbox', 'EUR'))).amount)).toBe('-0.3');
    expect(formatAmount((await ledger.balance(merchantClearing(m.id, 'EUR'))).amount)).toBe('0');
    const funds = await outsideFundsOf(sql, ownerOf(m.id));
    expect(funds.rows).toEqual([expect.objectContaining({ assetId: 'EUR', holder: 'partner', source: 'partner', available: '30' })]);

    // A dispute on it is the partner's to take back: nothing is debited from the business's pooled clearing.
    await ledger.post(otherPlatformCapture(m.id, 'EUR', '30'));
    await expect(
      pay.openChargeback({ disputeId: 'dp-test-partner', paymentId: payment.id, merchantId: m.id, amount: '30', assetId: 'EUR' }),
    ).rejects.toMatchObject({ code: 'pay.payment_not_in_our_custody' });
    expect(posts.filter((p) => p.idempotencyKey.includes('dp-test-partner'))).toHaveLength(0);
    expect(formatAmount((await ledger.balance(merchantClearing(m.id, 'EUR'))).amount)).toBe('30');
  });

  it('with no fee rate set for the partner, a bank transfer refuses before the payer is shown where to pay, and the business’s price never stands in', async () => {
    const pay = service({ partnerFeeBps: {} });
    const m = await business(pay);
    const link = await pay.createPaymentLink({ merchantId: m.id, label: 'TEST no partner rate', amount: amt('30'), currency: 'EUR' });
    await expect(
      pay.openCheckoutSession({ linkToken: link.token, geoCountry: 'DE', method: 'bank_transfer', payerName: 'Grace Hopper' }),
    ).rejects.toMatchObject({ code: 'pay.partner_fee_rate_unset', detail: { partnerId: 'bank-transfer-sandbox' } });
    expect(await sql`SELECT id FROM pay.payments`).toHaveLength(0);
    expect(await sql`SELECT id FROM pay.checkout_sessions`).toHaveLength(0);
    expect(posts).toEqual([]);
  });

  it("createPayment with the custody layer off uses the merchant's wallet", async () => {
    const pay = service();
    const m = await business(pay);
    await setWallet(m.id);

    const requestId = crypto.randomUUID();
    const created = await pay.createPayment({
      requestId,
      merchantId: m.id,
      amount: amt('100'),
      assetId: 'USDT',
      method: 'crypto',
      railAdapter: 'crypto-native',
    });

    const expectedAddress = receivingAddress(readExtendedPublicKey(XPUB), 0);
    const [paymentRow] = await sql<Array<{ custody: string }>>`SELECT custody FROM pay.payments WHERE id = ${created.id}`;
    expect(paymentRow?.custody).toBe('merchant_wallet');

    const receiveRows = await sql<Array<{ address: string; child_index: number }>>`
      SELECT address, child_index FROM pay.merchant_receive_addresses WHERE payment_id = ${created.id}`;
    expect(receiveRows).toEqual([{ address: expectedAddress, child_index: 0 }]);

    // Idempotent replay of createPayment returns the same payment and allocates no second address.
    const replayed = await pay.createPayment({
      requestId,
      merchantId: m.id,
      amount: amt('100'),
      assetId: 'USDT',
      method: 'crypto',
      railAdapter: 'crypto-native',
    });
    expect(replayed.id).toBe(created.id);
    expect(await sql`SELECT 1 FROM pay.merchant_receive_addresses`).toHaveLength(1);

    // Before funds arrive, authorize returns the merchant's own receiving address (not a platform-derived one).
    const pending = await pay.authorize(created.id);
    expect(pending.status).toBe('created');
    expect(pending.railRef).toBe(expectedAddress);
    expect(pending.railRef).not.toBe(await chain.acceptanceAddress(created.id, 'USDT'));

    // Once the payer pays the merchant's address, authorize and capture book only merchantFeeEarn.
    chain.creditAnother({ address: expectedAddress, assetId: 'USDT', amount: amt('100'), confirmations: 12, txHash: '0xapi1' });
    const authorized = await pay.authorize(created.id);
    expect(authorized.status).toBe('authorized');
    expect(authorized.railRef).toBe(expectedAddress);

    expect((await pay.capture(created.id)).status).toBe('captured');
    expect((await pay.capture(created.id)).status).toBe('captured');
    expect(posts.map((p) => p.idempotencyKey)).toEqual([`merchant-fee:earned:pay:${created.id}`]);
    expect(posts[0]!.reason).toBe('merchant_fee.earned');
    expect(formatAmount((await ledger.balance(houseFees('pay', 'USDT'))).amount)).toBe('2.5');
    expect(formatAmount((await ledger.balance(merchantFeeReceivableAccount('pay', m.id, 'USDT'))).amount)).toBe('-2.5');
    expect(formatAmount((await ledger.balance(merchantClearing(m.id, 'USDT'))).amount)).toBe('0');

    // A second API payment gets the next child index of the same wallet.
    const second = await pay.createPayment({
      merchantId: m.id,
      amount: amt('25'),
      assetId: 'USDT',
      method: 'crypto',
      railAdapter: 'crypto-native',
    });
    const [secondAddr] = await sql<Array<{ address: string; child_index: number }>>`
      SELECT address, child_index FROM pay.merchant_receive_addresses WHERE payment_id = ${second.id}`;
    expect(secondAddr).toEqual({ address: receivingAddress(readExtendedPublicKey(XPUB), 1), child_index: 1 });
  });

  it('createPayment keys custody on the rail so non-crypto gets partner and arbitrary method spellings cannot bypass merchant_wallet', async () => {
    const pay = service();
    const m = await business(pay);
    await setWallet(m.id);

    // Non-crypto rail gets partner custody, allocates no merchant wallet address, and books only partnerFeeEarn.
    const cardPayment = await pay.createPayment({
      merchantId: m.id,
      amount: amt('30'),
      assetId: 'USD',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    });
    const [cardRow] = await sql<Array<{ custody: string }>>`SELECT custody FROM pay.payments WHERE id = ${cardPayment.id}`;
    expect(cardRow?.custody).toBe('partner');
    expect(await sql`SELECT 1 FROM pay.merchant_receive_addresses WHERE payment_id = ${cardPayment.id}`).toHaveLength(0);

    expect((await pay.authorize(cardPayment.id)).status).toBe('authorized');
    expect((await pay.capture(cardPayment.id)).status).toBe('captured');
    expect(posts.map((p) => p.idempotencyKey)).toEqual([`partner-fee:earned:card-sandbox:${cardPayment.id}`]);
    expect(posts[0]!.reason).toBe('partner_fee.earned');
    expect(formatAmount((await ledger.balance(partnerFeeReceivableAccount('card-sandbox', 'USD'))).amount)).toBe('-0.3');
    expect(formatAmount((await ledger.balance(merchantClearing(m.id, 'USD'))).amount)).toBe('0');

    // A non-standard method string on crypto-native still gets merchant_wallet (cannot bypass to platform address).
    const customMethodCrypto = await pay.createPayment({
      merchantId: m.id,
      amount: amt('10'),
      assetId: 'USDT',
      method: 'usdt',
      railAdapter: 'crypto-native',
    });
    const [cryptoRow] = await sql<Array<{ custody: string }>>`SELECT custody FROM pay.payments WHERE id = ${customMethodCrypto.id}`;
    expect(cryptoRow?.custody).toBe('merchant_wallet');
    expect(await sql`SELECT 1 FROM pay.merchant_receive_addresses WHERE payment_id = ${customMethodCrypto.id}`).toHaveLength(1);

    // Calling a partner rail with method: 'crypto' still gets partner custody and allocates no merchant wallet address.
    const cryptoLabelledCard = await pay.createPayment({
      merchantId: m.id,
      amount: amt('10'),
      assetId: 'USD',
      method: 'crypto',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    });
    const [labelledRow] = await sql<Array<{ custody: string }>>`SELECT custody FROM pay.payments WHERE id = ${cryptoLabelledCard.id}`;
    expect(labelledRow?.custody).toBe('partner');
    expect(await sql`SELECT 1 FROM pay.merchant_receive_addresses WHERE payment_id = ${cryptoLabelledCard.id}`).toHaveLength(0);
  });

  it('createPayment with the custody layer off refuses missing wallet or blank fee rate before any payment row exists', async () => {
    const pay = service({ defaultFeeBps: null });
    const m = await business(pay);

    // Missing receiving wallet refuses before any row exists.
    await expect(
      pay.createPayment({
        merchantId: m.id,
        amount: amt('25'),
        assetId: 'USDT',
        method: 'crypto',
        railAdapter: 'crypto-native',
      }),
    ).rejects.toMatchObject({ code: 'pay.receiving_wallet_unset' });
    expect(await sql`SELECT id FROM pay.payments`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM pay.merchant_receive_addresses`).toHaveLength(0);

    // Blank merchant + default fee refuses before any row or receive address exists.
    const noFeeMerchant = await business(pay, { blankFee: true });
    await setWallet(noFeeMerchant.id);
    await expect(
      pay.createPayment({
        merchantId: noFeeMerchant.id,
        amount: amt('25'),
        assetId: 'USDT',
        method: 'crypto',
        railAdapter: 'crypto-native',
      }),
    ).rejects.toMatchObject({ code: 'pay.fee_bps_unset' });
    expect(await sql`SELECT id FROM pay.payments`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM pay.merchant_receive_addresses`).toHaveLength(0);

    // Missing partner fee rate refuses before any row exists.
    const noPartnerFee = service({ partnerFeeBps: {} });
    await expect(
      noPartnerFee.createPayment({
        merchantId: m.id,
        amount: amt('30'),
        assetId: 'USD',
        method: 'card',
        railAdapter: 'card-sandbox',
        instrument: { kind: 'card', token: 'tok_ok' },
      }),
    ).rejects.toMatchObject({ code: 'pay.partner_fee_rate_unset', detail: { partnerId: 'card-sandbox' } });
    expect(await sql`SELECT id FROM pay.payments`).toHaveLength(0);
  });

  it('createPayment with the custody layer on keeps platform custody unchanged', async () => {
    const pay = service({ custodyLayer: 'on' });
    const m = await business(pay);
    const created = await pay.createPayment({
      merchantId: m.id,
      amount: amt('25'),
      assetId: 'USDT',
      method: 'crypto',
      railAdapter: 'crypto-native',
    });
    const [row] = await sql<Array<{ custody: string }>>`SELECT custody FROM pay.payments WHERE id = ${created.id}`;
    expect(row?.custody).toBe('platform');
    expect(await sql`SELECT 1 FROM pay.merchant_receive_addresses`).toHaveLength(0);
  });

  it('concurrent createPayment calls allocate distinct receiving addresses without racing on child_index', async () => {
    const pay = service();
    const m = await business(pay);
    await setWallet(m.id);

    const [a, b] = await Promise.all([
      pay.createPayment({ merchantId: m.id, amount: amt('10'), assetId: 'USDT', method: 'crypto', railAdapter: 'crypto-native' }),
      pay.createPayment({ merchantId: m.id, amount: amt('20'), assetId: 'USDT', method: 'crypto', railAdapter: 'crypto-native' }),
    ]);
    const rows = await sql<Array<{ payment_id: string; child_index: number; address: string }>>`
      SELECT payment_id, child_index, address FROM pay.merchant_receive_addresses ORDER BY child_index ASC`;
    expect(rows.map((r) => r.child_index)).toEqual([0, 1]);
    expect(new Set(rows.map((r) => r.payment_id))).toEqual(new Set([a.id, b.id]));
    expect(rows[0]!.address).toBe(receivingAddress(readExtendedPublicKey(XPUB), 0));
    expect(rows[1]!.address).toBe(receivingAddress(readExtendedPublicKey(XPUB), 1));
  });

  it('createPayment with identity admission refuses missing wallet or fee before granting admission, so a later frozen retry cannot reuse a grant', async () => {
    let allow = true;
    let decisions = 0;
    const identity: IdentityOperationDecisionPort = {
      decide: async ({ intent }) => {
        decisions += 1;
        return allow
          ? { status: 'granted', intent, grantId: crypto.randomUUID(), identityVersion: '0', decidedAt: new Date().toISOString() }
          : { status: 'cancelled', intent, code: 'auth.account_frozen', decidedAt: new Date().toISOString() };
      },
    };
    const pay = service({ identityOperationAdmission: identity });
    const m = await business(pay);
    const requestId = crypto.randomUUID();
    const input = {
      requestId,
      merchantId: m.id,
      amount: amt('50'),
      assetId: 'USDT',
      method: 'crypto',
      railAdapter: 'crypto-native',
    };

    await expect(pay.createPayment(input)).rejects.toMatchObject({ code: 'pay.receiving_wallet_unset' });
    expect(decisions).toBe(0);
    expect(await sql`SELECT business_id FROM pay.payment_admissions`).toHaveLength(0);
    expect(await sql`SELECT id FROM pay.payments`).toHaveLength(0);

    // Account is frozen in identity before the wallet is configured; retrying the same requestId must ask identity fresh and be denied.
    await setWallet(m.id);
    allow = false;
    await expect(pay.createPayment(input)).rejects.toMatchObject({ code: 'pay.identity_admission_denied' });
    expect(decisions).toBe(1);
    expect(await sql`SELECT id FROM pay.payments`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM pay.merchant_receive_addresses`).toHaveLength(0);
  });

  async function openAuthorizedWalletPayment(pay: PayService, merchantId: string, amount = '100', currency = 'USDT') {
    const link = await pay.createPaymentLink({ merchantId, label: 'TEST retry fee', amount: amt(amount), currency });
    const { session, sessionToken } = await pay.openCheckoutSession({ linkToken: link.token, geoCountry: 'DE', method: 'crypto' });
    const address = session.instruction!.reference;
    const payment = await paymentOf(sessionToken);
    expect(payment.custody).toBe('merchant_wallet');
    chain.creditAnother({
      address,
      assetId: currency,
      amount: amt(amount),
      confirmations: 12,
      txHash: `0x${crypto.randomUUID().replace(/-/g, '')}`,
    });
    expect((await pay.authorize(payment.id)).status).toBe('authorized');
    return { payment, address, sessionToken };
  }

  async function capturedEvents(paymentId: string) {
    return sql<Array<{ payload: Record<string, unknown> }>>`
      SELECT payload FROM pay.payment_events WHERE payment_id = ${paymentId} AND event = 'captured' ORDER BY seq
    `;
  }

  it('capture retry after a fee increase completes with the fee already booked', async () => {
    let intakeAt: Date | undefined;
    const pay = service({
      guards: composeGuards({
        afterPaymentCaptureBooked: async (ctx) => {
          intakeAt = ctx.at;
        },
      }),
    });
    const m = await pay.createMerchant({ userId: OWNER, pricing: { feeBps: 100 } });
    await setWallet(m.id);
    const { payment, address } = await openAuthorizedWalletPayment(pay, m.id, '100', 'USDT');

    const booked = await ledger.post(
      recipes.merchantFeeEarn({
        module: 'pay',
        merchantId: m.id,
        paymentId: payment.id,
        assetId: 'USDT',
        grossAmount: amt('100'),
        rate: { bps: 100 },
      }),
    );
    const postsAfterBook = posts.length;
    await sql`UPDATE pay.merchants SET pricing = ${sql.json({ feeBps: 200 } as never)} WHERE id = ${m.id}`;

    await expect(pay.capture(payment.id)).resolves.toMatchObject({ id: payment.id, status: 'captured' });
    expect(posts.length).toBe(postsAfterBook);
    expect(intakeAt).toEqual(booked.postedAt);

    const events = await capturedEvents(payment.id);
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toEqual({ amount: '100', railRef: address, ledgerTxId: booked.id });
    expect(formatAmount((await ledger.balance(houseFees('pay', 'USDT'))).amount)).toBe('1');
    expect(formatAmount((await ledger.balance(merchantFeeReceivableAccount('pay', m.id, 'USDT'))).amount)).toBe('-1');
    expect(formatAmount((await ledger.balance(merchantClearing(m.id, 'USDT'))).amount)).toBe('0');
  });

  it('capture retry after the fee drops to 0 keeps the booked transaction', async () => {
    const pay = service();
    const m = await pay.createMerchant({ userId: OWNER, pricing: { feeBps: 100 } });
    await setWallet(m.id);
    const { payment, address } = await openAuthorizedWalletPayment(pay, m.id, '100', 'USDT');

    const booked = await ledger.post(
      recipes.merchantFeeEarn({
        module: 'pay',
        merchantId: m.id,
        paymentId: payment.id,
        assetId: 'USDT',
        grossAmount: amt('100'),
        rate: { bps: 100 },
      }),
    );
    const postsAfterBook = posts.length;
    await sql`UPDATE pay.merchants SET pricing = ${sql.json({ feeBps: 0 } as never)} WHERE id = ${m.id}`;

    await expect(pay.capture(payment.id)).resolves.toMatchObject({ id: payment.id, status: 'captured' });
    expect(posts.length).toBe(postsAfterBook);

    const events = await capturedEvents(payment.id);
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toEqual({ amount: '100', railRef: address, ledgerTxId: booked.id });
    expect(formatAmount((await ledger.balance(houseFees('pay', 'USDT'))).amount)).toBe('1');
    expect(formatAmount((await ledger.balance(merchantFeeReceivableAccount('pay', m.id, 'USDT'))).amount)).toBe('-1');
    expect(formatAmount((await ledger.balance(merchantClearing(m.id, 'USDT'))).amount)).toBe('0');
  });

  it('capture retry on a partner payment adopts the booked partnerFeeEarn across rate changes and empty HTTP meta', async () => {
    for (const nextPartnerFeeBps of [200, 0]) {
      const openPay = service({ partnerFeeBps: { 'bank-transfer-sandbox': 100 } });
      const m = await business(openPay);
      const link = await openPay.createPaymentLink({ merchantId: m.id, label: 'TEST partner retry', amount: amt('100'), currency: 'EUR' });
      const { session, sessionToken } = await openPay.openCheckoutSession({
        linkToken: link.token,
        geoCountry: 'DE',
        method: 'bank_transfer',
        payerName: 'Grace Hopper',
      });
      const ref = session.instruction!.reference;
      const delivery = bank.signWebhook({
        type: 'captured',
        assetId: 'EUR',
        id: `bt-retry-${nextPartnerFeeBps}`,
        ref,
        amount: '100',
        payerName: 'Grace Hopper',
      });
      bank.receive(bank.verifyWebhook(delivery));
      const payment = await paymentOf(sessionToken);
      expect(payment.custody).toBe('partner');
      expect((await openPay.authorize(payment.id)).status).toBe('authorized');

      const booked = await ledger.post(
        recipes.partnerFeeEarn({
          partnerId: 'bank-transfer-sandbox',
          module: 'pay',
          paymentId: payment.id,
          assetId: 'EUR',
          grossAmount: amt('100'),
          rate: { bps: 100 },
        }),
      );
      const postsAfterBook = posts.length;

      // Simulate HTTP getTxByKey returning empty meta (`meta: {}`) and a restarted service with a changed partner fee rate.
      const realGetTxByKey = ledger.getTxByKey.bind(ledger);
      ledger.getTxByKey = async (key: string) => {
        const tx = await realGetTxByKey(key);
        return tx ? { ...tx, meta: {} } : null;
      };
      try {
        const retryPay = service({ partnerFeeBps: { 'bank-transfer-sandbox': nextPartnerFeeBps } });
        await expect(retryPay.capture(payment.id)).resolves.toMatchObject({ id: payment.id, status: 'captured' });
      } finally {
        ledger.getTxByKey = realGetTxByKey;
      }

      expect(posts.length).toBe(postsAfterBook);
      const events = await capturedEvents(payment.id);
      expect(events).toHaveLength(1);
      expect(events[0]!.payload).toEqual({ amount: '100', railRef: ref, ledgerTxId: booked.id });
    }
    expect(formatAmount((await ledger.balance(houseFees('pay', 'EUR'))).amount)).toBe('2');
    expect(formatAmount((await ledger.balance(partnerFeeReceivableAccount('bank-transfer-sandbox', 'EUR'))).amount)).toBe('-2');
  });

  it('capture retry refuses with pay.ledger_receipt_mismatch when the booked fee key holds mismatched legs, asset, or meta', async () => {
    const pay = service();
    const m = await pay.createMerchant({ userId: OWNER, pricing: { feeBps: 100 } });
    await setWallet(m.id);

    const reversedCase = await openAuthorizedWalletPayment(pay, m.id, '100', 'USDT');
    await ledger.post(
      recipes.merchantFeeEarn({
        module: 'pay',
        merchantId: m.id,
        paymentId: reversedCase.payment.id,
        assetId: 'USDT',
        grossAmount: amt('100'),
        rate: { bps: 100 },
      }),
    );

    const wrongAssetCase = await openAuthorizedWalletPayment(pay, m.id, '100', 'USDT');
    await ledger.post(
      recipes.merchantFeeEarn({
        module: 'pay',
        merchantId: m.id,
        paymentId: wrongAssetCase.payment.id,
        assetId: 'USDC',
        grossAmount: amt('100'),
        rate: { bps: 100 },
      }),
    );

    const wrongGrossCase = await openAuthorizedWalletPayment(pay, m.id, '100', 'USDT');
    await ledger.post(
      recipes.merchantFeeEarn({
        module: 'pay',
        merchantId: m.id,
        paymentId: wrongGrossCase.payment.id,
        assetId: 'USDT',
        grossAmount: amt('500'),
        rate: { bps: 100 },
      }),
    );

    const realGetTxByKey = ledger.getTxByKey.bind(ledger);
    ledger.getTxByKey = async (key: string) => {
      const tx = await realGetTxByKey(key);
      if (!tx) return null;
      if (key.endsWith(reversedCase.payment.id)) {
        return {
          ...tx,
          meta: {},
          entries: tx.entries.map((entry) => ({
            ...entry,
            direction: entry.direction === 'credit' ? ('debit' as const) : ('credit' as const),
          })),
        };
      }
      return tx;
    };
    try {
      await expect(pay.capture(reversedCase.payment.id)).rejects.toMatchObject({ code: 'pay.ledger_receipt_mismatch' });
      await expect(pay.capture(wrongAssetCase.payment.id)).rejects.toMatchObject({ code: 'pay.ledger_receipt_mismatch' });
      await expect(pay.capture(wrongGrossCase.payment.id)).rejects.toMatchObject({ code: 'pay.ledger_receipt_mismatch' });
    } finally {
      ledger.getTxByKey = realGetTxByKey;
    }

    expect((await pay.getPayment(reversedCase.payment.id)).status).toBe('authorized');
    expect((await pay.getPayment(wrongAssetCase.payment.id)).status).toBe('authorized');
    expect((await pay.getPayment(wrongGrossCase.payment.id)).status).toBe('authorized');
  });

  it('saving or changing the receiving wallet without a fresh confirmation bound to the new key is refused', async () => {
    const merchant = await business(service());
    const other = HDKey.fromMasterSeed(toBytes(keccak256(toBytes('TEST another wallet')))).derive("m/44'/60'/0'").publicExtendedKey;

    // First save without confirmation refuses and writes nothing.
    await expect(setWallet(merchant.id, XPUB, { confirm: false })).rejects.toMatchObject({
      code: 'pay.receiving_wallet_step_up_required',
    });
    expect(await sql`SELECT 1 FROM pay.merchant_receiving_wallets`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM pay.merchant_notifications`).toHaveLength(0);

    // First save with an approval bound to another key or another session or wrong targetId refuses.
    const wrongKeyApproval = approvals.mint({ userId: OWNER, sessionId: SESSION_ID, merchantId: merchant.id, extendedPublicKey: other });
    await expect(setWallet(merchant.id, XPUB, { stepUpApprovalId: wrongKeyApproval })).rejects.toMatchObject({
      code: 'pay.receiving_wallet_step_up_required',
    });
    const wrongSessionApproval = approvals.mint({
      userId: OWNER,
      sessionId: OTHER_SESSION_ID,
      merchantId: merchant.id,
      extendedPublicKey: XPUB,
    });
    await expect(setWallet(merchant.id, XPUB, { stepUpApprovalId: wrongSessionApproval })).rejects.toMatchObject({
      code: 'pay.receiving_wallet_step_up_required',
    });
    const wrongDoorApproval = approvals.mint({
      userId: OWNER,
      sessionId: SESSION_ID,
      merchantId: merchant.id,
      extendedPublicKey: XPUB,
      targetId: 'pay.step_up.payoutDestination.set',
    });
    await expect(setWallet(merchant.id, XPUB, { stepUpApprovalId: wrongDoorApproval })).rejects.toMatchObject({
      code: 'pay.receiving_wallet_step_up_required',
    });
    expect(await sql`SELECT 1 FROM pay.merchant_receiving_wallets`).toHaveLength(0);

    // First save with a valid confirmation succeeds and records a notice.
    const firstApproval = approvals.mint({ userId: OWNER, sessionId: SESSION_ID, merchantId: merchant.id, extendedPublicKey: XPUB });
    const first = await setWallet(merchant.id, XPUB, { stepUpApprovalId: firstApproval });
    expect(first.wallet.set).toBe(true);
    expect(first.wallet.pending).toBeNull();
    expect(approvals.isConsumed(firstApproval)).toBe(true);

    // Changing the receiving wallet without a fresh confirmation is refused.
    await expect(setWallet(merchant.id, other, { confirm: false })).rejects.toMatchObject({
      code: 'pay.receiving_wallet_step_up_required',
    });
    // Reusing the already-spent approval is refused (single-use).
    await expect(setWallet(merchant.id, other, { stepUpApprovalId: firstApproval })).rejects.toMatchObject({
      code: 'pay.receiving_wallet_step_up_required',
    });
    // Active wallet is untouched and nothing is pending.
    const after = await walletsOf().get(ownerOf(merchant.id));
    expect(after.extendedPublicKey).toBe(XPUB);
    expect(after.pending).toBeNull();
  });

  it('changing the receiving wallet waits out the hold, keeps new payments on the old wallet until then, notifies, and refuses blank hold', async () => {
    const pay = service();
    const merchant = await business(pay);
    const otherAccount = HDKey.fromMasterSeed(toBytes(keccak256(toBytes('TEST second wallet')))).derive("m/44'/60'/0'");
    const otherXpub = otherAccount.publicExtendedKey;
    const otherFirst = receivingAddress(otherAccount, 0);

    await setWallet(merchant.id, XPUB);

    // Blank hold setting refuses a change before spending the confirmation, leaving the active wallet untouched.
    const blankHoldApproval = approvals.mint({
      userId: OWNER,
      sessionId: SESSION_ID,
      merchantId: merchant.id,
      extendedPublicKey: otherXpub,
    });
    await expect(setWallet(merchant.id, otherXpub, { holdSeconds: null, stepUpApprovalId: blankHoldApproval })).rejects.toMatchObject({
      code: 'pay.destination_hold_unset',
    });
    expect(approvals.isConsumed(blankHoldApproval)).toBe(false);
    expect((await walletsOf().get(ownerOf(merchant.id))).pending).toBeNull();

    // Confirmed change with a 60s hold stages the new key as pending and notifies the business.
    const changeAt = new Date(clockNow.getTime());
    const expectedActivatesAt = new Date(changeAt.getTime() + 60_000).toISOString();
    const staged = await setWallet(merchant.id, otherXpub, { holdSeconds: 60, stepUpApprovalId: blankHoldApproval });
    expect(approvals.isConsumed(blankHoldApproval)).toBe(true);
    expect(staged.replayed).toBe(false);
    expect(staged.wallet.extendedPublicKey).toBe(XPUB);
    expect(staged.wallet.pending).toEqual({
      family: 'evm',
      extendedPublicKey: otherXpub,
      firstAddress: otherFirst,
      activatesAt: expectedActivatesAt,
    });

    // Notice recorded with masked address (never exposing the full xpub or full address).
    const notices = await sql<Array<{ kind: string; title: string; body: string; subject_type: string }>>`
      SELECT kind, title, body, subject_type FROM pay.merchant_notifications WHERE merchant_id = ${merchant.id} ORDER BY created_at ASC`;
    expect(notices.map((n) => n.title)).toEqual(['Receiving wallet set', 'Receiving wallet change pending']);
    expect(notices[1]).toMatchObject({ kind: 'payout_destination', subject_type: 'receiving_wallet' });
    expect(notices[1]!.body).toContain(expectedActivatesAt);
    expect(notices[1]!.body).not.toContain(otherXpub);
    expect(notices[1]!.body).not.toContain(otherFirst);

    // Confirming the old active key while a change is pending is refused (must cancel via cancelPending).
    await expect(setWallet(merchant.id, XPUB)).rejects.toMatchObject({ code: 'pay.receiving_wallet_change_pending' });

    // During the hold, new crypto payments still go to the OLD wallet.
    const link = await pay.createPaymentLink({ merchantId: merchant.id, label: 'TEST during hold', amount: amt('25'), currency: 'USDT' });
    const duringHold = await pay.openCheckoutSession({ linkToken: link.token, geoCountry: 'DE', method: 'crypto' });
    expect(duringHold.session.instruction!.reference).toBe(receivingAddress(readExtendedPublicKey(XPUB), 0));

    // Still 1ms before activatesAt: allocateReceivingAddress still derives from the OLD wallet.
    const paymentBefore = await pay.createPayment({
      merchantId: merchant.id,
      amount: amt('10'),
      assetId: 'USDT',
      method: 'crypto',
      railAdapter: 'crypto-native',
    });
    expect(
      await sql<Array<{ address: string }>>`SELECT address FROM pay.merchant_receive_addresses WHERE payment_id = ${paymentBefore.id}`,
    ).toEqual([{ address: receivingAddress(readExtendedPublicKey(XPUB), 1) }]);

    // Once the hold passes, the new wallet activates and new payments derive from it.
    clockNow = new Date(changeAt.getTime() + 60_000);
    const afterHold = await walletsOf().get(ownerOf(merchant.id));
    expect(afterHold.extendedPublicKey).toBe(otherXpub);
    expect(afterHold.firstAddress).toBe(otherFirst);
    expect(afterHold.pending).toBeNull();
    // Cancelling after the hold already passed is refused.
    await expect(walletsOf().cancelPending(ownerOf(merchant.id))).rejects.toMatchObject({ code: 'pay.receiving_wallet_not_pending' });

    const afterSession = await pay.openCheckoutSession({ linkToken: link.token, geoCountry: 'DE', method: 'crypto' });
    expect(afterSession.session.instruction!.reference).toBe(otherFirst);
  });

  it('the owner can cancel a pending receiving wallet change during the hold; admins and API keys cannot', async () => {
    const pay = service();
    const merchant = await business(pay);
    const otherAccount = HDKey.fromMasterSeed(toBytes(keccak256(toBytes('TEST cancelled wallet')))).derive("m/44'/60'/0'");
    const otherXpub = otherAccount.publicExtendedKey;
    const startAt = new Date(clockNow.getTime());

    await setWallet(merchant.id, XPUB);
    await setWallet(merchant.id, otherXpub, { holdSeconds: 60 });

    // Admin and API key cannot cancel.
    await expect(walletsOf().cancelPending(ownerOf(merchant.id, { userId: ADMIN, role: 'admin' }))).rejects.toMatchObject({
      code: 'pay.team_role_forbidden',
    });
    await expect(walletsOf().cancelPending(ownerOf(merchant.id, { viaApiKey: true, interactive: false }))).rejects.toMatchObject({
      code: 'pay.receiving_wallet_interactive_only',
    });

    // Owner cancels during the hold.
    const cancelled = await walletsOf().cancelPending(ownerOf(merchant.id));
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.wallet.extendedPublicKey).toBe(XPUB);
    expect(cancelled.wallet.pending).toBeNull();

    // Second cancel refuses because nothing is pending anymore.
    await expect(walletsOf().cancelPending(ownerOf(merchant.id))).rejects.toMatchObject({ code: 'pay.receiving_wallet_not_pending' });

    // Cancellation notice is recorded.
    const notices = await sql<Array<{ title: string }>>`
      SELECT title FROM pay.merchant_notifications WHERE merchant_id = ${merchant.id} ORDER BY created_at ASC`;
    expect(notices.map((n) => n.title)).toEqual([
      'Receiving wallet set',
      'Receiving wallet change pending',
      'Receiving wallet change cancelled',
    ]);

    // Even past the original activatesAt, new payments keep going to the OLD wallet.
    clockNow = new Date(startAt.getTime() + 120_000);
    const link = await pay.createPaymentLink({ merchantId: merchant.id, label: 'TEST after cancel', amount: amt('25'), currency: 'USDT' });
    const afterCancel = await pay.openCheckoutSession({ linkToken: link.token, geoCountry: 'DE', method: 'crypto' });
    expect(afterCancel.session.instruction!.reference).toBe(receivingAddress(readExtendedPublicKey(XPUB), 0));
  });

  it('merchantReceivingWallet router passes principal.sid to step-up verification and supports cancelPending', async () => {
    const pay = service();
    const merchant = await business(pay);
    const otherAccount = HDKey.fromMasterSeed(toBytes(keccak256(toBytes('TEST router wallet')))).derive("m/44'/60'/0'");
    const otherXpub = otherAccount.publicExtendedKey;

    const r = createReceivingWalletRouter({
      sql,
      approvals: approvals.consumer,
      holdSeconds: 60,
      clock: () => clockNow,
    });
    const principal: Principal = {
      userId: OWNER,
      sub: OWNER,
      sid: SESSION_ID,
      scopes: ['pay:read', 'pay:write'],
      mfa: true,
      tier: 'full',
      expiresAt: new Date(Date.now() + 60_000),
    };
    const ctx: Context = {
      principal,
      service: null,
      region: 'DE',
      requestId: crypto.randomUUID(),
    };
    const caller = r.createCaller(ctx);

    // Without confirmation: refused.
    await expect(
      caller.merchantReceivingWallet.save({
        requestId: crypto.randomUUID(),
        expectedVersion: 0,
        family: 'evm',
        extendedPublicKey: XPUB,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', cause: { code: 'pay.receiving_wallet_step_up_required' } });

    // With valid confirmation bound to principal.sid: saved.
    const a1 = approvals.mint({ userId: OWNER, sessionId: SESSION_ID, merchantId: merchant.id, extendedPublicKey: XPUB });
    const saved1 = await caller.merchantReceivingWallet.save({
      requestId: crypto.randomUUID(),
      expectedVersion: 0,
      family: 'evm',
      extendedPublicKey: XPUB,
      stepUpApprovalId: a1,
    });
    expect(saved1.wallet.extendedPublicKey).toBe(XPUB);
    expect(saved1.wallet.pending).toBeNull();

    // Change with valid confirmation: staged pending.
    const a2 = approvals.mint({ userId: OWNER, sessionId: SESSION_ID, merchantId: merchant.id, extendedPublicKey: otherXpub });
    const saved2 = await caller.merchantReceivingWallet.save({
      requestId: crypto.randomUUID(),
      expectedVersion: saved1.wallet.version,
      family: 'evm',
      extendedPublicKey: otherXpub,
      stepUpApprovalId: a2,
    });
    expect(saved2.wallet.extendedPublicKey).toBe(XPUB);
    expect(saved2.wallet.pending?.extendedPublicKey).toBe(otherXpub);

    // Cancel pending through router: cleared.
    const cancelled = await caller.merchantReceivingWallet.cancelPending({});
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.wallet.pending).toBeNull();

    // And allocateReceivingAddress directly honours the clock for lazy promotion.
    const a3 = approvals.mint({ userId: OWNER, sessionId: SESSION_ID, merchantId: merchant.id, extendedPublicKey: otherXpub });
    await caller.merchantReceivingWallet.save({
      requestId: crypto.randomUUID(),
      expectedVersion: cancelled.wallet.version,
      family: 'evm',
      extendedPublicKey: otherXpub,
      stepUpApprovalId: a3,
    });
    const p1 = await pay.createPayment({
      merchantId: merchant.id,
      amount: amt('10'),
      assetId: 'USDT',
      method: 'crypto',
      railAdapter: 'crypto-native',
    });
    expect(await sql<Array<{ address: string }>>`SELECT address FROM pay.merchant_receive_addresses WHERE payment_id = ${p1.id}`).toEqual([
      { address: receivingAddress(readExtendedPublicKey(XPUB), 0) },
    ]);
    await sql`
      UPDATE pay.merchant_receiving_wallets
         SET pending_activates_at = ${new Date(Date.now() - 1_000)}
       WHERE merchant_id = ${merchant.id}`;
    const p2Id = crypto.randomUUID();
    await sql`
      INSERT INTO pay.payments (id, merchant_id, amount, currency, method, rail_adapter, status, custody)
      VALUES (${p2Id}, ${merchant.id}, 10, 'USDT', 'crypto', 'crypto-native', 'created', 'merchant_wallet')`;
    const promotedAddr = await allocateReceivingAddress(sql, merchant.id, p2Id);
    expect(promotedAddr).toBe(receivingAddress(otherAccount, 0));
  });
});
