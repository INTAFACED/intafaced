import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CUSTODY_LAYER_OFF_CODE,
  LedgerError,
  MemoryLedger,
  movesCustomerBalance,
  ownFundsPlaceAccount,
  parseAmount,
  recipes,
  rewardOwedAccount,
  userAvailable,
  type MemoryLedgerBook,
  type PostRequest,
} from '@intafaced/ledger-client';
import type { CampaignParticipant } from '@intafaced/contracts';
import type { CampaignDefinitionInput, CampaignReferral } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignService } from './campaigns.js';
import { campaignsLedgerOver } from './ledger-client.js';
import { PayoutSaga, ledgerRewardId } from './payouts.js';
import { ReferralService, referralRewardKey } from './referrals.js';
import { RewardPayer, rewardsPaidToWallet, unitsOf, type RewardChain } from './reward-payer.js';
import { TaskService } from './tasks.js';
import type { VenueDepositSource } from './venue-deposits.js';

/**
 * Two-sided referral rewards (CM-referral-03, J-campaigns-06 #3) against real Postgres, the in-memory reference ledger with
 * the custodial layer off, and an in-memory TEST chain. When an invitee qualifies, the referrer's reward and the invitee's
 * are each owed once from the programme's budget and paid once to that side's own connected wallet, booked under the
 * chain transaction that paid it. Every test ends with the invariant: each paid reward left our wallet on the chain
 * exactly once, to that side's wallet, for exactly its amount; what is still owed is exactly what the ledger owes; our
 * wallet's place in the book came down by exactly what was paid; and no customer account holds anything.
 */

const adminUrl = process.env.TEST_DATABASE_URL?.trim();
if (!adminUrl && (process.env.REQUIRE_POSTGRES === '1' || process.env.CI === 'true' || process.env.CI === '1')) {
  throw new Error('TEST_DATABASE_URL is required');
}
const available = adminUrl ? await postgresAvailable(adminUrl) : false;
const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));
const db: TestDatabase | null =
  available && adminUrl ? await createTestDatabase({ url: adminUrl, service: 'campaigns', migrations }) : null;

afterAll(async () => {
  await db?.drop();
});

function pg(): TestDatabase['sql'] {
  if (!db) throw new Error('Postgres unavailable');
  return db.sql;
}

const A = 'operator-a';
const B = 'operator-b';
const REFERRER = '00000000-0000-4000-8000-0000000000a1';
const FRIEND = '00000000-0000-4000-8000-0000000000b2';
const SECOND = '00000000-0000-4000-8000-0000000000b3';
const FUNDER = '00000000-0000-4000-8000-0000000000c3';
const MARKET = '11111111-1111-4111-8111-111111111111';
const HOUR = 3_600_000;
const OURS = '0x00000000000000000000000000000000ce510001';
const WALLET = { walletId: 'test-chain:rewards', address: OURS, tokenDecimals: 6 };
const VENUE = 'test-venue-sim';
/** Each person's own TEST wallet, connected in their own session. */
const WALLETS: Record<string, string> = {
  [REFERRER]: '0x1111111111111111111111111111111111111111',
  [FRIEND]: '0x2222222222222222222222222222222222222222',
  [SECOND]: '0x3333333333333333333333333333333333333333',
};
const sessionOf = (userId: string) => ({ 'x-test-session-of': userId });

const PROGRAMME: CampaignReferral = {
  sides: 'double',
  criteria: { verification: 'full', asset: 'USDC', depositMin: '20', tradeVolumeMin: '10', windowSeconds: 7 * 24 * 3600 },
  rewards: { referrer: { asset: 'USDC', amount: '1' }, referee: { asset: 'USDC', amount: '0.5' } },
};

const people = new Map<string, CampaignParticipant>();
const participants = { read: async (userId: string) => people.get(userId) ?? null };
const person = (userId: string, status: CampaignParticipant['status'] = 'active'): CampaignParticipant => ({
  userId,
  accountType: 'individual',
  region: 'DE',
  status,
  kycTier: 'full',
});

let names = 0;
const definition = (over: Partial<CampaignDefinitionInput> = {}): CampaignDefinitionInput => ({
  name: `TEST referral ${(names += 1)}`,
  type: 'referral',
  rules: 'TEST referral rules',
  startsAt: new Date(Date.now() - HOUR).toISOString(),
  endsAt: new Date(Date.now() + 30 * 24 * HOUR).toISOString(),
  participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
  budget: { asset: 'USDC', limit: '100' },
  limits: { perCustomer: { count: 100, periodSeconds: 86_400 }, totalRedemptions: null },
  referral: PROGRAMME,
  ...over,
});

async function live(over: Partial<CampaignDefinitionInput> = {}) {
  const s = new CampaignService({ sql: pg(), timeZone: () => 'UTC', participants });
  const c = await s.create({ definition: definition(over), actor: A });
  await s.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
  await s.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
  return s.transition({ id: c.id, action: 'activate', revision: 1, actor: A });
}

/** svc-ledger with the custodial layer off: a post that moves a customer balance is refused. */
function custodyOff(inner: MemoryLedger) {
  const posts: string[] = [];
  const ledger: MemoryLedgerBook = {
    post: async (request: PostRequest) => {
      if (movesCustomerBalance(request.entries)) throw new LedgerError('custody layer off', CUSTODY_LAYER_OFF_CODE);
      const tx = await inner.post(request);
      posts.push(request.idempotencyKey);
      return tx;
    },
    balance: (ref) => inner.balance(ref),
    balances: (t, id) => inner.balances(t, id),
    getTx: (id) => inner.getTx(id),
    getTxByKey: (key) => inner.getTxByKey(key),
  };
  return { ledger, posts };
}

/** An in-memory TEST chain: token balances and every transfer it took, each mined at once. */
function testChain() {
  const balances = new Map<string, bigint>();
  const transfers: { hash: string; from: string; to: string; units: bigint; block: bigint }[] = [];
  let block = 1n;
  let taken = 0;
  const chain: RewardChain = {
    head: async () => block,
    holds: async (from) => balances.get(from) ?? 0n,
    async send(from, to, units) {
      const have = balances.get(from) ?? 0n;
      if (have < units) throw new Error('TEST chain: transfer amount exceeds balance');
      const hash = `0x${(taken += 1).toString(16).padStart(64, 'b')}`;
      block += 1n;
      balances.set(from, have - units);
      balances.set(to, (balances.get(to) ?? 0n) + units);
      transfers.push({ hash, from, to, units, block });
      return hash;
    },
    receipt: async (hash) => (transfers.some((t) => t.hash === hash) ? true : null),
    find: async (from, to, units, fromBlock) =>
      transfers.filter((t) => t.from === from && t.to === to && t.units === units && t.block >= fromBlock).map((t) => t.hash),
  };
  return { chain, balances, transfers };
}

let book: MemoryLedger;
let wire: ReturnType<typeof custodyOff>;
let world: ReturnType<typeof testChain>;
let saga: PayoutSaga;
let tasks: TaskService;
let referrals: ReferralService;
let payer: RewardPayer;
let funded = 0n;

/** Each session's own connected wallet, as the venue room reads it from that session. */
const wallets: VenueDepositSource = {
  wallets: async (forwarded) => {
    const who = forwarded['x-test-session-of'];
    return who && WALLETS[who] ? [WALLETS[who]!] : null;
  },
  deposits: async () => null,
};

let seeds = 0;
/** TEST USDC in the rewards engine (from our own fees) and moved to our rewards wallet, in the book and on the chain. */
async function fund(amount: string) {
  const ref = `seed-${(seeds += 1)}`;
  const a = parseAmount(amount);
  await book.post(recipes.deposit({ userId: FUNDER, assetId: 'USDC', amount: a, rail: 'test', railRef: ref }));
  await book.post(recipes.feeCharge({ chargeId: ref, userId: FUNDER, module: 'trade', mode: 'asset', assetId: 'USDC', amount: a }));
  await book.post(recipes.sweepFeesToRewards({ windowId: ref, sourceModule: 'trade', assetId: 'USDC', amount: a }));
  await book.post(
    recipes.builderFeeEarn({ venueId: VENUE, venueAccount: '0xowner', fillId: `f-${ref}`, assetId: 'USDC', amount: a, userId: FUNDER }),
  );
  await book.post(recipes.builderFeeReceive({ venueId: VENUE, claimId: ref, assetId: 'USDC', amount: a }));
  await book.post(
    recipes.ownFundsMove({
      from: { kind: 'venue-builder-account', venueId: VENUE },
      to: { kind: 'treasury-wallet', walletId: WALLET.walletId },
      assetId: 'USDC',
      amount: a,
      reference: `0x${ref}`,
    }),
  );
  world.balances.set(OURS, (world.balances.get(OURS) ?? 0n) + unitsOf(a, 6)!);
  funded += a;
}

let events = 0;
const attach = (userId: string) =>
  referrals.onAttached({ userId, referrerId: REFERRER, attachedAt: new Date(Date.now() - 60_000).toISOString() });
/** Every step the programme names, each from the invitee's own event; returns the events so they can be delivered again. */
async function qualify(userId: string) {
  const at = new Date().toISOString();
  const verified = { userId, tier: 'full', eventId: `kyc-${(events += 1)}`, at };
  const deposit = { userId, depositId: `dep-${(events += 1)}`, asset: 'USDC', amount: '20', at };
  const fill = { userId, fillId: `fill-${(events += 1)}`, marketId: MARKET, quoteAmount: '10', at };
  await referrals.onVerified(verified);
  await referrals.onDeposit(deposit);
  await referrals.onFill(fill);
  return async () => {
    await referrals.onVerified(verified);
    await referrals.onDeposit(deposit);
    await referrals.onFill(fill);
  };
}

type Row = { reward_key: string; campaign_id: string; account_id: string; amount: string; state: string; reason: string | null };
const intents = () =>
  pg()<Row[]>`
    SELECT reward_key, campaign_id, account_id, amount::text AS amount, state, reason FROM campaigns.reward_intents
    ORDER BY reward_key`;
const intent = async (key: string) => (await intents()).find((r) => r.reward_key === key)!;
const lines = (key: string) =>
  pg()<{ outcome: string; reason: string | null }[]>`
    SELECT outcome, reason FROM campaigns.redemption_attempts WHERE reward_key = ${key} ORDER BY id`;
/** Each person opens their own page in their own session, which notes their connected wallet on their open rewards. */
async function eachOpensTheirPage() {
  await referrals.myInvitees({ referrerId: REFERRER, forwarded: sessionOf(REFERRER) });
  for (const who of [FRIEND, SECOND]) await tasks.myRewards({ accountId: who, forwarded: sessionOf(who) });
}

/** The reconciler's pass once its interval has run since each intent's last attempt. */
async function reconcileLater() {
  await pg()`UPDATE campaigns.reward_intents SET last_attempt_at = now() - interval '1 hour' WHERE last_attempt_at IS NOT NULL`;
  return saga.reconcile();
}

/** The invariant (see the file's comment). */
async function reconciles() {
  let paidUnits = 0n;
  for (const r of await intents()) {
    const amount = parseAmount(r.amount);
    const owed = (await book.balance(rewardOwedAccount(ledgerRewardId(r.campaign_id, r.reward_key)))).amount;
    expect(owed, r.reward_key).toBe(r.state === 'owed' ? amount : 0n);
    const [payment] = await pg()<{ chain_tx: string | null; to_wallet: string }[]>`
      SELECT chain_tx, to_wallet FROM campaigns.reward_payments WHERE reward_key = ${r.reward_key}`;
    const sent = world.transfers.filter((t) => t.hash === payment?.chain_tx);
    if (r.state === 'paid') {
      // Once, from our wallet to this side's own wallet, for exactly its reward, booked under that chain transaction.
      expect(sent, r.reward_key).toEqual([expect.objectContaining({ from: OURS, to: WALLETS[r.account_id], units: unitsOf(amount, 6) })]);
      expect(await book.getTxByKey(`campaigns:reward-paid:${sent[0]!.hash}`), r.reward_key).not.toBeNull();
      paidUnits += sent[0]!.units;
    } else {
      expect(sent, r.reward_key).toEqual([]);
    }
  }
  expect(world.transfers.filter((t) => t.from === OURS).reduce((n, t) => n + t.units, 0n)).toBe(paidUnits);
  expect(-(await book.balance(ownFundsPlaceAccount({ kind: 'treasury-wallet', walletId: WALLET.walletId }, 'USDC'))).amount).toBe(
    funded - paidUnits * 10n ** 12n,
  );
  for (const who of [REFERRER, FRIEND, SECOND]) expect((await book.balance(userAvailable(who, 'USDC'))).amount).toBe(0n);
  expect(book.reconcile()).toEqual({ ok: true });
}

describe.skipIf(!db)('J-campaigns-06 #3: each side’s referral reward is owed once and paid once to that side’s connected wallet', () => {
  beforeEach(async () => {
    await pg()`TRUNCATE campaigns.reward_payments, campaigns.redemption_attempts, campaigns.reward_intents,
        campaigns.referral_events, campaigns.referral_invitees, campaigns.pot_fundings, campaigns.audit_log,
        campaigns.campaigns CASCADE`;
    people.clear();
    for (const who of [REFERRER, FRIEND, SECOND]) people.set(who, person(who));
    book = new MemoryLedger();
    wire = custodyOff(book);
    world = testChain();
    funded = 0n;
    const ledger = campaignsLedgerOver(wire.ledger);
    saga = new PayoutSaga({
      sql: pg(),
      ledger,
      reconcileAfterSeconds: 1,
      rewardCeiling: { perCampaign: parseAmount('50'), total: parseAmount('50') },
    });
    tasks = new TaskService({
      sql: pg(),
      participants,
      saga,
      markets: null,
      timeZone: () => 'UTC',
      rollbackWindowSeconds: 86_400,
      venueDeposits: wallets,
      rewardsPaidTo: rewardsPaidToWallet(pg()),
    });
    referrals = new ReferralService({
      sql: pg(),
      markets: { symbolOf: async () => 'BTC/USDC' },
      saga,
      payTo: (accountId, forwarded) => tasks.recordPayTo(accountId, forwarded),
    });
    payer = new RewardPayer({
      sql: pg(),
      ledger,
      chain: world.chain,
      wallet: WALLET,
      postingEnabled: async () => true,
      standing: async (accountId) => people.get(accountId)?.status ?? null,
    });
  });

  // Catches: a redelivered qualifying event writing or owing a side's reward a second time, or a side paid to the other side's wallet; types and the single-delivery tests miss it, only a repeat delivery and two wallets show it.
  it('owes the referrer’s reward and the invitee’s once each, even when every event comes again, and pays each once to that side’s own wallet with its chain transaction', async () => {
    await fund('5');
    const programme = await live();
    await attach(FRIEND);
    const again = await qualify(FRIEND);
    const mine = referralRewardKey({ campaignId: programme.id, inviteeId: FRIEND, side: 'referrer', accountId: REFERRER });
    const theirs = referralRewardKey({ campaignId: programme.id, inviteeId: FRIEND, side: 'referee', accountId: FRIEND });
    expect((await intents()).map((r) => [r.reward_key, r.account_id, r.amount, r.state])).toEqual(
      [
        [mine, REFERRER, '1.000000000000000000', 'owed'],
        [theirs, FRIEND, '0.500000000000000000', 'owed'],
      ].sort((x, y) => x[0]!.localeCompare(y[0]!)),
    );
    // Every event delivered twice more: still one reward per side, each owed once in the ledger.
    await again();
    await again();
    expect(await intents()).toHaveLength(2);
    expect(wire.posts.filter((k) => k.startsWith('campaigns:owe:'))).toHaveLength(2);
    // Before either side has a wallet connected, nothing is sent: each waits, owed, with the reason.
    await payer.pass();
    expect(world.transfers).toEqual([]);
    expect((await intent(mine)).reason).toBe('campaigns.no_connected_wallet');
    // Each opens their own page in their own session: their own wallet is noted, and each is paid once to it.
    await eachOpensTheirPage();
    await payer.pass();
    await payer.pass();
    expect((await intents()).map((r) => r.state)).toEqual(['paid', 'paid']);
    expect(world.transfers.map((t) => [t.to, t.units])).toEqual(
      expect.arrayContaining([
        [WALLETS[REFERRER], 1_000_000n],
        [WALLETS[FRIEND], 500_000n],
      ]),
    );
    expect(world.transfers).toHaveLength(2);
    // The referrer reads their own reward with its chain transaction, and their invitee's state only.
    const [row] = (await referrals.myInvitees({ referrerId: REFERRER })).invitees;
    const paidToMe = world.transfers.find((t) => t.to === WALLETS[REFERRER])!.hash;
    expect(row!.rewards).toEqual({
      mine: { state: 'paid', status: 'paid', asset: 'USDC', amount: '1', reason: null, chainTx: paidToMe },
      theirs: { state: 'paid', status: 'paid', asset: 'USDC', amount: '0.5', reason: null, chainTx: null },
    });
    expect(JSON.stringify(row)).not.toContain(WALLETS[FRIEND]!.slice(2));
    // The invitee reads their own, with the chain transaction that paid their wallet.
    const own = (await tasks.myRewards({ accountId: FRIEND })).rewards.find((r) => r.rewardKey === theirs)!;
    expect(own.payout).toMatchObject({ chainTx: world.transfers.find((t) => t.to === WALLETS[FRIEND])!.hash, toWallet: WALLETS[FRIEND] });
    // Later passes and the reconciler add nothing.
    await reconcileLater();
    await payer.pass();
    expect(world.transfers).toHaveLength(2);
    await reconciles();
  });

  // Catches: an empty pot dropping the reward or booking a debt the budget can't cover, or the reconciler owing it twice once funded; types miss it, the same key on a later pass is the only fault.
  it('with the reward pot empty, each side is pending funding with nothing booked, and is owed and paid once after funding', async () => {
    const programme = await live();
    await attach(FRIEND);
    await qualify(FRIEND);
    const keys = [
      referralRewardKey({ campaignId: programme.id, inviteeId: FRIEND, side: 'referrer', accountId: REFERRER }),
      referralRewardKey({ campaignId: programme.id, inviteeId: FRIEND, side: 'referee', accountId: FRIEND }),
    ];
    expect((await intents()).map((r) => [r.state, r.reason])).toEqual([
      ['pending_funding', 'ledger.insufficient_funds'],
      ['pending_funding', 'ledger.insufficient_funds'],
    ]);
    expect(wire.posts).toEqual([]);
    for (const key of keys) expect((await book.balance(rewardOwedAccount(ledgerRewardId(programme.id, key)))).amount).toBe(0n);
    // Still unfunded: the reconciler tries the same keys again and books nothing.
    expect((await reconcileLater()).intents).toBe(2);
    expect(wire.posts).toEqual([]);
    expect((await intents()).map((r) => r.state)).toEqual(['pending_funding', 'pending_funding']);
    // Funded: the reconciler owes each once, on its same key, and the payer pays each once.
    await fund('5');
    await reconcileLater();
    await reconcileLater();
    expect((await intents()).map((r) => [r.state, r.reason])).toEqual([
      ['owed', 'campaigns.reward_payout_unavailable'],
      ['owed', 'campaigns.reward_payout_unavailable'],
    ]);
    expect(wire.posts.filter((k) => k.startsWith('campaigns:owe:'))).toHaveLength(2);
    await eachOpensTheirPage();
    await payer.pass();
    await payer.pass();
    expect((await intents()).map((r) => r.state)).toEqual(['paid', 'paid']);
    expect(world.transfers).toHaveLength(2);
    await reconciles();
  });

  // Catches: the payer sending a reward to a frozen account, or sending when the account's standing can't be read; types miss it, the standing is read at pay time only.
  it('an invitee frozen at pay time keeps their reward owed with nothing sent, the referrer’s is paid, and theirs is paid once when they are active again', async () => {
    await fund('5');
    const programme = await live();
    await attach(FRIEND);
    await qualify(FRIEND);
    const mine = referralRewardKey({ campaignId: programme.id, inviteeId: FRIEND, side: 'referrer', accountId: REFERRER });
    const theirs = referralRewardKey({ campaignId: programme.id, inviteeId: FRIEND, side: 'referee', accountId: FRIEND });
    await eachOpensTheirPage();
    people.set(FRIEND, person(FRIEND, 'frozen'));
    await payer.pass();
    await payer.pass();
    expect(await intent(mine)).toMatchObject({ state: 'paid' });
    expect(await intent(theirs)).toMatchObject({ state: 'owed', reason: 'account.frozen' });
    expect(world.transfers.map((t) => t.to)).toEqual([WALLETS[REFERRER]]);
    // One line for the hold, however many passes look at it.
    expect((await lines(theirs)).filter((l) => l.outcome === 'withheld')).toEqual([{ outcome: 'withheld', reason: 'account.frozen' }]);
    await reconciles();
    // Unread standing: nothing is sent and nothing is said.
    people.delete(FRIEND);
    await payer.pass();
    expect(world.transfers).toHaveLength(1);
    people.set(FRIEND, person(FRIEND));
    await payer.pass();
    await payer.pass();
    expect(await intent(theirs)).toMatchObject({ state: 'paid' });
    expect(world.transfers.filter((t) => t.to === WALLETS[FRIEND])).toHaveLength(1);
    await reconciles();
  });

  // Catches: a side past the budget's room silently dropped or still booked; types miss it, the refusal is a stored code, not a thrown error.
  it('a side the budget has no room for is withheld with the budget’s refusal, and nothing is booked for it', async () => {
    await fund('5');
    const programme = await live({ budget: { asset: 'USDC', limit: '2' } });
    await attach(FRIEND);
    await attach(SECOND);
    await qualify(FRIEND);
    await qualify(SECOND);
    // 1 + 0.5 for the first invitee leaves 0.5: the second invitee's own reward fits, the referrer's second does not.
    const refused = await intent(referralRewardKey({ campaignId: programme.id, inviteeId: SECOND, side: 'referrer', accountId: REFERRER }));
    expect(refused).toMatchObject({ state: 'withheld', reason: 'campaigns.budget_exhausted' });
    expect(
      await intent(referralRewardKey({ campaignId: programme.id, inviteeId: SECOND, side: 'referee', accountId: SECOND })),
    ).toMatchObject({ state: 'owed' });
    expect(wire.posts.some((k) => k.includes(SECOND) && k.includes('referrer'))).toBe(false);
    expect((await referrals.myInvitees({ referrerId: REFERRER })).invitees[1]!.rewards.mine).toMatchObject({
      state: 'withheld',
      reason: 'campaigns.budget_exhausted',
    });
    await reconciles();
  });
});
