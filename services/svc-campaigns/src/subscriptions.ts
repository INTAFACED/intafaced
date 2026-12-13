import type { FastifyBaseLogger } from 'fastify';
import type { JetStreamEventBus } from '@intafaced/events';
import type { ReferralService } from './referrals.js';
import type { TaskService } from './tasks.js';

export interface SubscriptionGroup {
  what: string;
  attach: (bus: JetStreamEventBus) => Promise<void>;
}

export function campaignSubscriptions(deps: {
  tasks: TaskService;
  referrals: ReferralService;
  sagaWired: boolean;
  log: FastifyBaseLogger;
}): SubscriptionGroup[] {
  const { tasks, referrals, sagaWired, log } = deps;
  return [
    {
      what: 'to trade.fill.settled: task progress waits, trying again',
      attach: async (bus) => {
        await bus.subscribe(
          'fillSettled',
          async (fill) => {
            await tasks.onFill(fill);
          },
          { durable: 'campaigns-task-fill-settled' },
        );
        await bus.subscribe(
          'payDepositCreditPosted',
          async (deposit) => {
            if (!sagaWired) log.warn({ depositId: deposit.depositId }, 'earning skipped: campaigns.reward_saga_unwired');
            await tasks.onEarningEvent({
              trigger: 'pay.deposit_credit.posted',
              eventId: deposit.depositId,
              userId: deposit.userId,
              at: deposit.creditedAt,
              values: { amount: deposit.amount },
              assets: { amount: deposit.assetId },
            });
          },
          { durable: 'campaigns-earn-deposit-credited' },
        );
      },
    },
    {
      what: 'the welcome checklist events: it waits, trying again',
      attach: async (bus) => {
        await bus.subscribe(
          'userCreated',
          async (user, envelope) => {
            await tasks.onSignUp({ userId: user.userId, eventId: envelope.idempotencyKey, at: envelope.occurredAt });
          },
          { durable: 'campaigns-welcome-user-created' },
        );
        await bus.subscribe(
          'kycApproved',
          async (kyc, envelope) => {
            await tasks.onWelcomeEvent({
              userId: kyc.userId,
              event: 'identity.verified',
              eventId: envelope.idempotencyKey,
              at: envelope.occurredAt,
            });
          },
          { durable: 'campaigns-welcome-kyc-approved' },
        );
        await bus.subscribe(
          'fillSettled',
          async (fill) => {
            await tasks.onWelcomeEvent({ userId: fill.userId, event: 'trade.fill', eventId: fill.fillId, at: fill.ts });
          },
          { durable: 'campaigns-welcome-fill-settled' },
        );
        await bus.subscribe(
          'referralCreated',
          async (edge) => {
            await referrals.onAttached(edge);
          },
          { durable: 'campaigns-referral-attached' },
        );
        await bus.subscribe(
          'kycApproved',
          async (kyc, envelope) => {
            await referrals.onVerified({ userId: kyc.userId, tier: kyc.tier, eventId: envelope.idempotencyKey, at: envelope.occurredAt });
          },
          { durable: 'campaigns-referral-kyc-approved' },
        );
        await bus.subscribe(
          'payDepositCreditPosted',
          async (deposit) => {
            await referrals.onDeposit({
              userId: deposit.userId,
              depositId: deposit.depositId,
              asset: deposit.assetId,
              amount: deposit.amount,
              at: deposit.creditedAt,
            });
          },
          { durable: 'campaigns-referral-deposit-credited' },
        );
        await bus.subscribe(
          'fillSettled',
          async (fill) => {
            await referrals.onFill({
              userId: fill.userId,
              fillId: fill.fillId,
              marketId: fill.marketId,
              quoteAmount: fill.quoteAmount,
              at: fill.ts,
            });
          },
          { durable: 'campaigns-referral-fill-settled' },
        );
      },
    },
    {
      what: 'bank.card_cashback.earned: card cashback waits, trying again',
      attach: async (bus) => {
        await bus.subscribe(
          'bankCardCashbackEarned',
          async (earned) => {
            if (!sagaWired) log.warn({ authorizationId: earned.authorizationId }, 'earning skipped: campaigns.reward_saga_unwired');
            await tasks.onEarningEvent({
              trigger: 'bank.card_cashback.earned',
              eventId: earned.authorizationId,
              userId: earned.userId,
              at: earned.earnedAt,
              values: { amount: earned.spend, cashback: earned.cashback },
              assets: { amount: earned.assetId, cashback: earned.assetId },
            });
          },
          { durable: 'campaigns-earn-card-cashback' },
        );
      },
    },
  ];
}
