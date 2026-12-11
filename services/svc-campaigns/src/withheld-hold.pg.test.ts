import { campaignsLedgerOver } from './ledger-client.js';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryLedger, parseAmount, recipes, type RewardCeiling } from '@intafaced/ledger-client';
import type { CampaignParticipant } from '@intafaced/contracts';
import type { CampaignDefinitionInput } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignService } from './campaigns.js';
import { PayoutSaga } from './payouts.js';
import { RewardPayer, rewardsPaidToWallet, unitsOf, type RewardChain } from './reward-payer.js';
import { RiskService } from './risk.js';
import { TaskService } from './tasks.js';
import type { VenueDepositSource } from './venue-deposits.js';

const adminUrl = process.env.TEST_DATABASE_URL?.trim();
if (!adminUrl && (process.env.REQUIRE_POSTGRES === '1' || process.env.CI === 'true' || process.env.CI === '1')) {
  throw new Error('TEST_DATABASE_URL is required');
}
const available = await postgresAvailable(adminUrl);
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

const A = 'operator-a';
const B = 'operator-b';
const ME = '00000000-0000-4000-8000-0000000000a1';
const FUNDER = '00000000-0000-4000-8000-0000000000c3';
const HOUR = 3_600_000;
const CEILING: RewardCeiling = { perCampaign: parseAmount('50'), total: parseAmount('100') };
const OURS = '0x00000000000000000000000000000000ce510001';
const MY_WALLET = '0x1111111111111111111111111111111111111111';
const WALLET = { walletId: 'test-chain:rewards', address: OURS, tokenDecimals: 6 };

describe.skipIf(!available)('a reward withheld at payout keeps the hold it has not served (#10261)', () => {
  it('keeps hold_until and blocks immediate on-chain payment when re-claimed before hold_until passes', async () => {
    const book = new MemoryLedger();
    const balances = new Map<string, bigint>();
    const transfers: { hash: string; from: string; to: string; units: bigint; block: bigint }[] = [];
    let block = 1n;
    const chain: RewardChain = {
      head: async () => block,
      holds: async (from) => balances.get(from) ?? 0n,
      async send(from, to, units) {
        const hash = `0x${(transfers.length + 1).toString(16).padStart(64, 'b')}`;
        block += 1n;
        balances.set(from, (balances.get(from) ?? 0n) - units);
        balances.set(to, (balances.get(to) ?? 0n) + units);
        transfers.push({ hash, from, to, units, block });
        return hash;
      },
      receipt: async (hash) => (transfers.some((t) => t.hash === hash) ? true : null),
      find: async (from, to, units, fromBlock) =>
        transfers.filter((t) => t.from === from && t.to === to && t.units === units && t.block >= fromBlock).map((t) => t.hash),
    };

    const seedAmt = parseAmount('100');
    await book.post(recipes.deposit({ userId: FUNDER, assetId: 'USDC', amount: seedAmt, rail: 'test', railRef: 'seed-4' }));
    await book.post(
      recipes.feeCharge({ chargeId: 'seed-4', userId: FUNDER, module: 'trade', mode: 'asset', assetId: 'USDC', amount: seedAmt }),
    );
    await book.post(recipes.sweepFeesToRewards({ windowId: 'seed-4', sourceModule: 'trade', assetId: 'USDC', amount: seedAmt }));
    await book.post(
      recipes.builderFeeEarn({
        venueId: 'test-venue',
        venueAccount: '0xowner',
        fillId: 'f-4',
        assetId: 'USDC',
        amount: seedAmt,
        userId: FUNDER,
      }),
    );
    await book.post(recipes.builderFeeReceive({ venueId: 'test-venue', claimId: 'seed-4', assetId: 'USDC', amount: seedAmt }));
    await book.post(
      recipes.ownFundsMove({
        from: { kind: 'venue-builder-account', venueId: 'test-venue' },
        to: { kind: 'treasury-wallet', walletId: WALLET.walletId },
        assetId: 'USDC',
        amount: seedAmt,
        reference: '0xseed4',
      }),
    );
    balances.set(OURS, unitsOf(seedAmt, 6)!);

    // Account is active during claimOnce(), then freezes before risk.judge() inside saga.attempt(), then unfreezes.
    const statuses: CampaignParticipant['status'][] = ['active', 'frozen', 'active', 'active'];
    let reads = 0;
    const participants = {
      read: async (userId: string): Promise<CampaignParticipant> => ({
        userId,
        accountType: 'individual',
        region: 'DE',
        status: statuses[Math.min(reads++, statuses.length - 1)]!,
        kycTier: 'full',
      }),
    };

    const t0 = Date.now();
    let clock = t0;
    const now = () => new Date(clock);
    const campaigns = new CampaignService({ sql: db!.sql, timeZone: () => 'UTC', participants, now });
    const risk = new RiskService({
      sql: db!.sql,
      ledger: campaignsLedgerOver(book),
      participants,
      threshold: 2,
      appealWindowSeconds: 600,
      now,
    });
    const saga = new PayoutSaga({
      sql: db!.sql,
      ledger: campaignsLedgerOver(book),
      reconcileAfterSeconds: 1,
      rewardCeiling: CEILING,
      gate: risk,
    });
    const wallets: VenueDepositSource = {
      wallets: async (fwd) => (fwd['x-intafaced-principal'] === ME ? [MY_WALLET] : null),
      deposits: async () => null,
    };
    const tasks = new TaskService({
      sql: db!.sql,
      participants,
      saga,
      markets: null,
      timeZone: () => 'UTC',
      rollbackWindowSeconds: 86_400,
      venueDeposits: wallets,
      rewardsPaidTo: rewardsPaidToWallet(db!.sql),
      now,
    });
    const payer = new RewardPayer({
      sql: db!.sql,
      ledger: campaignsLedgerOver(book),
      chain,
      wallet: WALLET,
      postingEnabled: async () => true,
      now,
    });

    const def: CampaignDefinitionInput = {
      name: 'TEST hold bypass on re-claim',
      type: 'task',
      rules: 'TEST rules',
      startsAt: new Date(t0 - HOUR).toISOString(),
      endsAt: new Date(t0 + 24 * HOUR).toISOString(),
      participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
      budget: { asset: 'USDC', limit: '100' },
      limits: { perCustomer: { count: 100, periodSeconds: 86_400 }, totalRedemptions: null },
      reward: { asset: 'USDC', amount: '10' },
      tasks: {
        steps: [{ title: 'TEST buy', event: 'trade.fill', market: null, side: 'buy', count: 1, streakDays: null }],
        claimWindowSeconds: 3600,
        holdSeconds: 3600,
        lock: null,
        kycGate: 'basic',
      },
    };
    const c = await campaigns.create({ definition: def, actor: A });
    await campaigns.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
    await campaigns.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
    await campaigns.transition({ id: c.id, action: 'activate', revision: 1, actor: A });
    await campaigns.join({ campaignId: c.id, accountId: ME });
    await db!.sql`INSERT INTO campaigns.task_completions (campaign_id, account_id, completed_at) VALUES (${c.id}, ${ME}, ${now()})`;

    // First claim: written qualified with hold_until = t0 + 1h, then risk.judge sees 'frozen' -> 'withheld' with hold_until intact.
    const first = await tasks.claim({ campaignId: c.id, accountId: ME, forwarded: { 'x-intafaced-principal': ME } });
    expect(first.reward.state).toBe('withheld');

    // Account unfreezes 1 second later and re-claims: still 59m59s before hold_until.
    clock = t0 + 1000;
    await tasks.claim({ campaignId: c.id, accountId: ME, forwarded: { 'x-intafaced-principal': ME } });

    const [row] = await db!.sql<{ hold_until: Date | null }[]>`
      SELECT hold_until FROM campaigns.reward_intents WHERE reward_key = ${first.reward.rewardKey}`;
    expect(row!.hold_until).not.toBeNull();
    expect(await payer.pass()).toEqual({ sent: 0, paid: 0 });
    expect(transfers).toEqual([]);

    // The hold it has left ends with the account active: the check at hold end releases it, and it is paid once.
    clock = t0 + HOUR + 1000;
    await tasks.releaseHolds();
    expect((await payer.pass()).sent).toBe(1);
    expect(transfers.map((t) => [t.from, t.to, t.units])).toEqual([[OURS, MY_WALLET, unitsOf(parseAmount('10'), 6)]]);
  });
});
