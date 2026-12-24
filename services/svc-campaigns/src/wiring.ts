import type { FastifyBaseLogger } from 'fastify';
import type { Sql } from 'postgres';
import { parseAmount } from '@intafaced/ledger-client';
import { CampaignService, parseTimeZone } from './campaigns.js';
import { createVenueFillSource } from './venue-fills.js';
import { FeeRebateService } from './fee-rebates.js';
import { TrialPassService, createTierPassDoor } from './trial-passes.js';
import { parseRuleLimit } from './rules.js';
import { createLedgerClient } from './ledger-client.js';
import { createMarketNames } from './markets.js';
import { ReferralService } from './referrals.js';
import { createParticipantClient } from './participants.js';
import { PayoutSaga } from './payouts.js';
import { RiskService } from './risk.js';
import { RewardPayer, rewardsPaidToWallet } from './reward-payer.js';
import { ledgerPostingEnabled, testRewardChain } from './test-chain.js';
import { withPayFaults, type PayFaults } from './test-pay-fault.js';
import { TaskService } from './tasks.js';
import { createVenueDepositSource } from './venue-deposits.js';
import { VoucherService } from './vouchers.js';
import { env } from './env.js';
import type { CampaignServices } from './router.js';
import type { Pass } from './passes.js';
import { campaignSubscriptions, type SubscriptionGroup } from './subscriptions.js';

export interface CampaignWiring {
  services: CampaignServices & Required<Pick<CampaignServices, 'risk'>>;
  passes: Pass[];
  subscriptions: SubscriptionGroup[];
  readiness: () => Record<string, string>;
  warnings: string[];
  summary: { participants: boolean; ledger: boolean; payer: boolean };
}

export function wireCampaigns(deps: {
  sql: Sql;
  log: FastifyBaseLogger;
  s2sKey: Parameters<typeof createParticipantClient>[2];
  payFaults: PayFaults;
}): CampaignWiring {
  const { sql, log, s2sKey, payFaults } = deps;
  const warn = (msg: string, detail: Record<string, unknown>) => log.warn({ ...detail }, msg);

  const timeZone = parseTimeZone(env.CAMPAIGNS_PLATFORM_TIME_ZONE);
  const participantsWired = Boolean(env.IDENTITY_URL && env.INTERNAL_SERVICE_SECRET);
  const participants = participantsWired
    ? createParticipantClient(env.IDENTITY_URL!, env.INTERNAL_SERVICE_SECRET!, s2sKey)
    : { read: async () => null };
  const ruleLimits = {
    depth: parseRuleLimit('CAMPAIGNS_RULE_DEPTH_LIMIT', env.CAMPAIGNS_RULE_DEPTH_LIMIT),
    size: parseRuleLimit('CAMPAIGNS_RULE_SIZE_LIMIT', env.CAMPAIGNS_RULE_SIZE_LIMIT),
  };
  const campaigns = new CampaignService({ sql, timeZone: () => timeZone, participants, ruleLimits: () => ruleLimits });
  const ledger =
    env.LEDGER_URL && env.INTERNAL_SERVICE_SECRET ? createLedgerClient(env.LEDGER_URL, env.INTERNAL_SERVICE_SECRET, s2sKey) : null;
  const reconcileAfterSeconds = env.CAMPAIGNS_RECONCILE_AFTER_SECONDS ?? null;
  const ceilingOf = (raw: string | undefined) => (raw === undefined ? null : parseAmount(raw));
  const rewardCeiling = {
    perCampaign: ceilingOf(env.CAMPAIGNS_REWARD_CEILING_PER_CAMPAIGN),
    total: ceilingOf(env.CAMPAIGNS_REWARD_CEILING_TOTAL),
  };
  const risk = new RiskService({
    sql,
    ledger,
    participants: participantsWired ? participants : null,
    threshold: env.CAMPAIGNS_RISK_SIGNAL_THRESHOLD ?? null,
    appealWindowSeconds: env.CAMPAIGNS_RISK_APPEAL_WINDOW_SECONDS ?? null,
  });
  const saga = ledger ? new PayoutSaga({ sql, ledger, reconcileAfterSeconds, rewardCeiling, gate: risk }) : null;
  if (saga) risk.useSaga(saga);
  const markets = env.TRADE_URL ? createMarketNames({ tradeUrl: env.TRADE_URL }) : null;
  const tradeReads =
    env.TRADE_URL && env.INTERNAL_SERVICE_SECRET
      ? { tradeUrl: env.TRADE_URL, internalSecret: env.INTERNAL_SERVICE_SECRET, s2s: s2sKey }
      : null;
  const venueDeposits = env.PROTOCOL_URL && tradeReads ? createVenueDepositSource({ protocolUrl: env.PROTOCOL_URL, ...tradeReads }) : null;
  const tasks = new TaskService({
    venueDeposits,
    rewardsPaidTo: rewardsPaidToWallet(sql),
    sql,
    participants,
    saga,
    markets,
    timeZone: () => timeZone,
    rollbackWindowSeconds: env.CAMPAIGNS_ROLLBACK_WINDOW_SECONDS ?? null,
  });
  const payTo = (accountId: string, forwarded: Parameters<TaskService['recordPayTo']>[1]) => tasks.recordPayTo(accountId, forwarded);
  const referrals = new ReferralService({ sql, markets, release: () => tasks.releaseHolds(), log: warn });

  const attemptLimits =
    env.CAMPAIGNS_VOUCHER_ATTEMPTS_PER_ACCOUNT && env.CAMPAIGNS_VOUCHER_ATTEMPTS_PER_ADDRESS && env.CAMPAIGNS_VOUCHER_ATTEMPT_WINDOW_SECONDS
      ? {
          perAccount: env.CAMPAIGNS_VOUCHER_ATTEMPTS_PER_ACCOUNT,
          perAddress: env.CAMPAIGNS_VOUCHER_ATTEMPTS_PER_ADDRESS,
          windowSeconds: env.CAMPAIGNS_VOUCHER_ATTEMPT_WINDOW_SECONDS,
        }
      : null;
  const vouchers = new VoucherService({ sql, participants, campaigns, saga, attemptLimits: () => attemptLimits, payTo });

  const payDecimals = env.CAMPAIGNS_TEST_CHAIN_TOKEN_DECIMALS ?? null;
  const feeRebates = new FeeRebateService({
    sql,
    saga,
    fills: tradeReads ? createVenueFillSource(tradeReads) : null,
    payDecimals,
    log: warn,
  });

  const trialPasses = new TrialPassService({ sql, door: tradeReads ? createTierPassDoor(tradeReads) : null });

  const payWallet = /^(.+)=(0x[0-9a-fA-F]{40})$/.exec(env.CAMPAIGNS_REWARD_PAY_WALLET ?? '');
  const payer =
    ledger &&
    env.LEDGER_URL &&
    payWallet &&
    env.CAMPAIGNS_REWARD_PAY_INTERVAL_MS &&
    env.CAMPAIGNS_TEST_CHAIN_RPC_URL &&
    env.CAMPAIGNS_TEST_CHAIN_TOKEN &&
    env.CAMPAIGNS_TEST_CHAIN_TOKEN_DECIMALS !== undefined &&
    env.CAMPAIGNS_TEST_CHAIN_ID
      ? new RewardPayer({
          sql,
          ledger,
          chain: withPayFaults(
            testRewardChain({
              rpcUrl: env.CAMPAIGNS_TEST_CHAIN_RPC_URL,
              token: env.CAMPAIGNS_TEST_CHAIN_TOKEN,
              chainId: env.CAMPAIGNS_TEST_CHAIN_ID,
            }),
            payFaults,
          ),
          wallet: { walletId: payWallet[1]!, address: payWallet[2]!, tokenDecimals: env.CAMPAIGNS_TEST_CHAIN_TOKEN_DECIMALS },
          postingEnabled: ledgerPostingEnabled(env.LEDGER_URL),
        })
      : null;

  const caught = (what: string) => (err: unknown) => {
    log.error({ err }, what);
    return -1;
  };
  const TICK_MS = 5_000;
  const passes: Pass[] = [];
  if (saga && reconcileAfterSeconds) {
    passes.push({
      name: 'reward reconcile pass',
      everyMs: reconcileAfterSeconds * 1000,
      maxIdleMs: 30_000,
      hasWork: (result) => Boolean(result),
      run: async () => {
        const released = await tasks.releaseHolds().catch(caught('reward hold release failed'));
        const settled = await tasks.settleLocks().catch(caught('locked reward settle failed'));
        const reconciled = await saga.reconcile().catch(caught('reward reconcile failed'));
        if (released !== 0 || settled !== 0) return true;
        return typeof reconciled === 'number' ? reconciled !== 0 : reconciled.intents > 0 || reconciled.fundings > 0;
      },
    });
  }
  if (payer && env.CAMPAIGNS_REWARD_PAY_INTERVAL_MS) {
    passes.push({
      name: 'reward payment pass',
      everyMs: env.CAMPAIGNS_REWARD_PAY_INTERVAL_MS,
      maxIdleMs: 30_000,
      hasWork: (result) => Boolean(result),
      run: async () => {
        const out = await payer.pass();
        return out.sent > 0 || out.paid > 0;
      },
    });
  }
  passes.push(
    {
      name: 'voucher expiry',
      everyMs: 15_000,
      maxIdleMs: 60_000,
      hasWork: (result) => Boolean(result),
      run: async () => {
        const [expired, pruned] = await Promise.all([
          vouchers.expire().catch(caught('voucher expiry failed')),
          vouchers.pruneAttempts().catch(caught('voucher attempt prune failed')),
        ]);
        return expired !== 0 || pruned !== 0;
      },
    },
    {
      name: 'fee rebate pass',
      everyMs: TICK_MS,
      maxIdleMs: 30_000,
      hasWork: (result) => typeof result === 'number' && result > 0,
      run: () => feeRebates.tick(),
    },
  );

  const warnings: string[] = [];
  if (!participantsWired) {
    warnings.push('IDENTITY_URL or INTERNAL_SERVICE_SECRET is unset: campaigns with exclusions or a region list read unread');
  }
  if (!markets) warnings.push('TRADE_URL is unset: a task step that names a market counts no fill');
  if (!venueDeposits) warnings.push('PROTOCOL_URL, TRADE_URL or INTERNAL_SERVICE_SECRET is unset: the welcome deposit task reads unread');
  if (!saga) {
    warnings.push(
      'LEDGER_URL or INTERNAL_SERVICE_SECRET is unset: every claim refuses campaigns.reward_saga_unwired and no earning rule pays',
    );
  }
  if (!payer) warnings.push('no reward payer: an owed reward stays owed (campaigns.reward_payout_unavailable)');

  return {
    services: { campaigns, tasks, vouchers, referrals, trialPasses, risk },
    passes,
    subscriptions: campaignSubscriptions({ tasks, referrals, sagaWired: saga !== null, log }),
    readiness: () => ({
      timeZone: timeZone ?? 'campaigns.timezone_unset',
      ruleLimits: ruleLimits.depth && ruleLimits.size ? 'set' : 'campaigns.rule_limits_unset',
      voucherAttempts: attemptLimits ? 'set' : 'campaigns.attempt_limit_unset',
      ledger: saga ? 'set' : 'campaigns.reward_saga_unwired',
      reconciler: saga && reconcileAfterSeconds ? 'set' : 'campaigns.reconcile_unset',
      riskThreshold: risk.threshold === null ? 'campaigns.risk_threshold_unset' : 'set',
      appealWindow: risk.appealWindowSeconds === null ? 'campaigns.appeal_window_unset' : 'set',
    }),
    warnings,
    summary: { participants: participantsWired, ledger: Boolean(saga), payer: Boolean(payer) },
  };
}
