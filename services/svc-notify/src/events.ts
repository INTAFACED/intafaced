import {
  agentActionCompleted,
  agentActionRejected,
  bankMarginCalled,
  personalRequestCreated,
  personalRequestSettled,
  personalTransferPosted,
  payDepositCreditPosted,
  bankScheduledReminder,
  bankScheduledFailed,
  coreOpsReconciliationAlertAccepted,
  coreOpsReconciliationAlertOpened,
  coreOpsReconciliationAlertResolved,
  coreOpsReconciliationAlertUpdated,
  copySkipped,
  copyStopped,
  recurringBuySuspended,
  agentUsageAlertCrossed,
  agentAlertFired,
  agentApprovalRequested,
  agentRunCompleted,
  supportTicketResolved,
  quantOrderFilled,
  fillSettled,
  kycApproved,
  ledgerFreezeUpdated,
  venueDelistingScheduled,
  venueRiskAlerted,
  venueMarginUseWarned,
  venueOrderFilled,
  walletArrivalConfirmed,
  venueProfitLockReady,
  venueExitFailed,
  venueBalanceChanged,
  orderUpdated,
  p2pEscrowLocked,
  p2pEscrowRefunded,
  p2pEscrowReleased,
  p2pOfferPaused,
  academyDiscussionPostDeleted,
  p2pRemarkCaseOpened,
  p2pTraderPosted,
  p2pTradeDisputed,
  p2pTradeFiatSent,
  positionUpdated,
  rankUpdated,
  securityFactorChanged,
  stakeCreated,
  wiringSocketReason,
  type EventBus,
  type EventName,
  type Handler,
  type PayloadOf,
  type Subscription,
} from '@intafaced/events';
import type { MessageKey } from '@intafaced/i18n';
import { noticeFreezeChange } from './freeze-notice.js';
import { noticeVenueDelisting } from './venue-delisting-notice.js';
import * as reconFeed from './reconciliation-alert-feed/feed.js';
import { z } from 'zod';
import { MemoryReconAlertFeedStore, type ReconAlertFeedStore } from './reconciliation-alert-feed/feed.js';
import { DEPOSIT_CREDITED_BODY_KEY, DEPOSIT_CREDITED_KIND, DEPOSIT_CREDITED_TITLE_KEY } from './deposit-credit-notice.js';
import type { CreateResult, NotifyService } from './notify-service.js';
import type { Severity } from './store.js';

const QUANT_FILL_KIND = 'quant.fill';
const VENUE_DEPOSIT_KIND = 'trade.venue.deposit';
const VENUE_DEPOSIT_AMOUNT = /^(?!0+(?:\.0+)?$)\d+(?:\.\d+)?$/;
import { notifyEventConsumerCount } from './event-wiring-matrix.js';

export interface PendingConsumer {
  readonly event: EventName;
  readonly subject: string;
  readonly durable: string;
  readonly reason: string;
  readonly socket: string | null;
}

export interface SubscriptionReport {
  readonly subscriptions: readonly Subscription[];
  readonly pending: readonly PendingConsumer[];
}

type PositionStatus = PayloadOf<'positionUpdated'>['status'];

export interface PositionNotifyPolicy {
  readonly statuses: readonly PositionStatus[];
  readonly severity: Severity;
}

const DEFAULT_POSITION_NOTIFY_POLICY: PositionNotifyPolicy = {
  statuses: ['liquidated'],
  severity: 'critical',
};

type OrderStatus = PayloadOf<'orderUpdated'>['status'];

export interface OrderTerminalNotifyPolicy {
  readonly statuses: readonly OrderStatus[];
  readonly severity: Severity;
}

const DEFAULT_ORDER_TERMINAL_NOTIFY_POLICY: OrderTerminalNotifyPolicy = {
  statuses: ['cancelled', 'rejected', 'expired'],
  severity: 'info',
};

const APPROVAL_REQUESTED_TITLE_KEYS: Readonly<Record<string, MessageKey>> = {
  'support.ticket.comment': 'notify.agents.approval.requested.comment.title',
};

const FACTOR_CHANGED_TITLE_KEYS: Record<PayloadOf<'securityFactorChanged'>['change'], MessageKey> = {
  totp_added: 'notify.identity.security.totp_added.title',
  totp_removed: 'notify.identity.security.totp_removed.title',
  totp_replaced: 'notify.identity.security.totp_replaced.title',
  passkey_added: 'notify.identity.security.passkey_added.title',
  passkey_removed: 'notify.identity.security.passkey_removed.title',
  password_changed: 'notify.identity.security.password_changed.title',
  new_device: 'notify.identity.security.new_device.title',
  api_key_revoked: 'notify.identity.security.api_key_revoked.title',
};

type AgentActionKind = PayloadOf<'agentActionCompleted'>['kind'];

export interface AgentActionCompletedNotifyPolicy {
  readonly kinds: readonly AgentActionKind[];
  readonly severity: Severity;
}

const DEFAULT_AGENT_ACTION_COMPLETED_NOTIFY_POLICY: AgentActionCompletedNotifyPolicy = {
  kinds: ['completion', 'session_close'],
  severity: 'info',
};

export interface SubscribeOptions {
  readonly positionNotify?: PositionNotifyPolicy;
  readonly orderNotify?: OrderTerminalNotifyPolicy;
  readonly agentActionCompletedNotify?: AgentActionCompletedNotifyPolicy;
  readonly reconAlertFeed?: ReconAlertFeedStore;
  readonly now?: () => Date;
}

/** A person's own agent has a page; a built-in one is on the page of all agents. */
const agentPage = (agentId: string): string => (z.guid().safeParse(agentId).success ? `/agents/${agentId}` : '/agents');

function nakIfRetryable(...results: readonly CreateResult[]): void {
  const wants = results.filter((r) => r.dispatch?.retry);
  if (wants.length === 0) return;
  const detail = wants
    .flatMap((r) => r.dispatch!.outcomes.filter((o) => o.retryable).map((o) => `${o.channel}: ${o.detail ?? 'unknown'}`))
    .join('; ');
  throw new Error(`notify fan-out wants a retry for ${wants[0]!.dispatch!.notificationId} — ${detail}`);
}

interface Attachment {
  subscription: Subscription | null;
  pending: PendingConsumer | null;
}

const ALERT_MEASURE_WORDS = { refusal_rate: 'Refusal rate', failure_rate: 'Failure rate', cost: 'Cost in the fee asset' } as const;

async function attach<K extends EventName>(
  bus: EventBus,
  event: K,
  subject: string,
  durable: string,
  handler: Handler<K>,
): Promise<Attachment> {
  try {
    return { subscription: await bus.subscribe(event, handler, { durable }), pending: null };
  } catch (err) {
    return {
      subscription: null,
      pending: {
        event,
        subject,
        durable,
        reason: err instanceof Error ? err.message : String(err),
        socket: wiringSocketReason(event, 'publisher'),
      },
    };
  }
}

export async function subscribeNotificationEvents(
  bus: EventBus,
  notify: NotifyService,
  options: SubscribeOptions = {},
): Promise<SubscriptionReport> {
  const attachments: Attachment[] = [];
  const positionPolicy = options.positionNotify ?? DEFAULT_POSITION_NOTIFY_POLICY;
  const agentCompletedPolicy = options.agentActionCompletedNotify ?? DEFAULT_AGENT_ACTION_COMPLETED_NOTIFY_POLICY;
  const orderPolicy = options.orderNotify ?? DEFAULT_ORDER_TERMINAL_NOTIFY_POLICY;

  attachments.push(
    await attach(bus, 'fillSettled', fillSettled.subject, 'notify-fill-settled', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'trade.fill',
          titleKey: 'notify.trade.fill.title',
          bodyKey: 'notify.trade.fill.body',
          params: {
            fillId: payload.fillId,
            orderId: payload.orderId,
            marketId: payload.marketId,
            side: payload.side,
            price: payload.price,
            qty: payload.qty,
          },
          href: `/trade/orders/${payload.orderId}`,
          severity: 'info',
          sourceSubject: fillSettled.subject,
          sourceIdempotencyKey: payload.fillId,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'orderUpdated', orderUpdated.subject, 'notify-order-updated', async (payload) => {
      if (!orderPolicy.statuses.includes(payload.status)) return;

      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'trade.order.terminal',
          titleKey: 'notify.trade.order.terminal.title',
          bodyKey: 'notify.trade.order.terminal.body',
          params: {
            orderId: payload.orderId,
            marketId: payload.marketId,
            status: payload.status,
            side: payload.side,
            type: payload.type,
            qty: payload.qty,
            filledQty: payload.filledQty,
            price: payload.price,
            clientOrderId: payload.clientOrderId,
            ts: payload.ts,
          },
          href: `/trade/orders/${payload.orderId}`,
          severity: orderPolicy.severity,
          sourceSubject: orderUpdated.subject,
          sourceIdempotencyKey: `${payload.orderId}:${payload.status}`,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'positionUpdated', positionUpdated.subject, 'notify-position-updated', async (payload) => {
      if (!positionPolicy.statuses.includes(payload.status)) return;

      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'trade.position.liquidated',
          titleKey: 'notify.trade.position.liquidated.title',
          bodyKey: 'notify.trade.position.liquidated.body',
          params: {
            positionId: payload.positionId,
            marketId: payload.marketId,
            symbol: payload.symbol,
            side: payload.side,
            status: payload.status,
            contracts: payload.contracts,
            entryPrice: payload.entryPrice,
            notional: payload.notional,
            ts: payload.ts,
          },
          href: '/trade/futures',
          severity: positionPolicy.severity,
          sourceSubject: positionUpdated.subject,
          sourceIdempotencyKey: `${payload.positionId}:${payload.status}`,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'p2pEscrowLocked', p2pEscrowLocked.subject, 'notify-p2p-escrow-locked', async (payload) => {
      const base = {
        kind: 'p2p.escrow.locked',
        titleKey: 'notify.p2p.escrow.locked.title',
        bodyKey: 'notify.p2p.escrow.locked.body',
        params: {
          tradeId: payload.tradeId,
          asset: payload.asset,
          amount: payload.amount,
          fiatCurrency: payload.fiatCurrency,
          fiatAmount: payload.fiatAmount,
        },
        href: `/p2p/orders/${payload.tradeId}`,
        severity: 'action' as const,
        sourceSubject: p2pEscrowLocked.subject,
      };

      const seller = await notify.create({ ...base, userId: payload.sellerId, sourceIdempotencyKey: `${payload.tradeId}:seller` });
      const buyer = await notify.create({ ...base, userId: payload.buyerId, sourceIdempotencyKey: `${payload.tradeId}:buyer` });
      nakIfRetryable(seller, buyer);
    }),
  );

  attachments.push(
    await attach(bus, 'p2pEscrowReleased', p2pEscrowReleased.subject, 'notify-p2p-escrow-released', async (payload) => {
      const base = {
        kind: 'p2p.escrow.released',
        titleKey: 'notify.p2p.escrow.released.title',
        bodyKey: 'notify.p2p.escrow.released.body',
        params: {
          tradeId: payload.tradeId,
          asset: payload.asset,
          amount: payload.amount,
          fee: payload.fee,
          resolvedBy: payload.resolvedBy,
        },
        href: `/p2p/orders/${payload.tradeId}`,
        severity: 'info' as const,
        sourceSubject: p2pEscrowReleased.subject,
      };

      const seller = await notify.create({ ...base, userId: payload.sellerId, sourceIdempotencyKey: `${payload.tradeId}:seller` });
      const buyer = await notify.create({ ...base, userId: payload.buyerId, sourceIdempotencyKey: `${payload.tradeId}:buyer` });
      nakIfRetryable(seller, buyer);
    }),
  );

  attachments.push(
    await attach(bus, 'p2pEscrowRefunded', p2pEscrowRefunded.subject, 'notify-p2p-escrow-refunded', async (payload) => {
      const base = {
        kind: 'p2p.escrow.refunded',
        titleKey: 'notify.p2p.escrow.refunded.title',
        bodyKey: 'notify.p2p.escrow.refunded.body',
        params: {
          tradeId: payload.tradeId,
          asset: payload.asset,
          amount: payload.amount,
          resolvedBy: payload.resolvedBy,
          reason: payload.reason,
        },
        href: `/p2p/orders/${payload.tradeId}`,
        severity: 'action' as const,
        sourceSubject: p2pEscrowRefunded.subject,
      };

      const seller = await notify.create({ ...base, userId: payload.sellerId, sourceIdempotencyKey: `${payload.tradeId}:seller` });
      const buyer = await notify.create({ ...base, userId: payload.buyerId, sourceIdempotencyKey: `${payload.tradeId}:buyer` });
      nakIfRetryable(seller, buyer);
    }),
  );

  attachments.push(
    await attach(bus, 'p2pTradeDisputed', p2pTradeDisputed.subject, 'notify-p2p-trade-disputed', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.openedBy,
          kind: 'p2p.trade.disputed',
          titleKey: 'notify.p2p.trade.disputed.title',
          bodyKey: 'notify.p2p.trade.disputed.body',
          params: {
            tradeId: payload.tradeId,
            disputeId: payload.disputeId,
            reason: payload.reason,
            moderatorDeadline: payload.moderatorDeadline,
          },
          href: `/p2p/orders/${payload.tradeId}`,
          severity: 'action',
          sourceSubject: p2pTradeDisputed.subject,
          sourceIdempotencyKey: payload.disputeId,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'p2pTradeFiatSent', p2pTradeFiatSent.subject, 'notify-p2p-trade-fiat-sent', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.sellerId,
          kind: 'p2p.trade.fiat_sent',
          titleKey: 'notify.p2p.trade.fiat_sent.title',
          bodyKey: 'notify.p2p.trade.fiat_sent.body',
          params: { tradeId: payload.tradeId },
          href: `/p2p/orders/${payload.tradeId}`,
          severity: 'action',
          sourceSubject: p2pTradeFiatSent.subject,
          sourceIdempotencyKey: `${payload.tradeId}:seller`,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'p2pOfferPaused', p2pOfferPaused.subject, 'notify-p2p-offer-paused', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.makerId,
          kind: 'p2p.offer.paused',
          titleKey: 'notify.p2p.offer.paused.title',
          bodyKey: 'notify.p2p.offer.paused.body',
          params: { instrumentId: payload.instrumentId, methodId: payload.methodId, count: String(payload.offerIds.length) },
          href: '/p2p',
          severity: 'action',
          sourceSubject: p2pOfferPaused.subject,
          sourceIdempotencyKey: `${payload.instrumentId}:maker`,
        }),
      );
    }),
  );

  attachments.push(
    await attach(
      bus,
      'academyDiscussionPostDeleted',
      academyDiscussionPostDeleted.subject,
      'notify-academy-discussion-post-deleted',
      async (payload) => {
        nakIfRetryable(
          await notify.create({
            userId: payload.authorId,
            kind: 'academy.discussion_post.deleted',
            titleKey: 'notify.academy.discussion_post.deleted.title',
            bodyKey: 'notify.academy.discussion_post.deleted.body',
            params: { count: String(payload.posts), course: payload.courseTitle, reason: payload.reason },
            href: null,
            severity: 'info',
            sourceSubject: academyDiscussionPostDeleted.subject,
            sourceIdempotencyKey: `${payload.eventId}:author`,
          }),
        );
      },
    ),
  );

  attachments.push(
    await attach(bus, 'p2pTraderPosted', p2pTraderPosted.subject, 'notify-p2p-trader-posted', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.followerId,
          kind: 'p2p.trader.posted',
          titleKey: 'notify.p2p.trader.posted.title',
          bodyKey: 'notify.p2p.trader.posted.body',
          params: {
            offerId: payload.offerId,
            traderId: payload.traderId,
            side: payload.side,
            asset: payload.asset,
            fiatCurrency: payload.fiatCurrency,
          },
          href: `/p2p?makerId=${encodeURIComponent(payload.traderId)}`,
          severity: 'info',
          sourceSubject: p2pTraderPosted.subject,
          sourceIdempotencyKey: `${payload.offerId}:${payload.followerId}`,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'p2pRemarkCaseOpened', p2pRemarkCaseOpened.subject, 'notify-p2p-remark-case-opened', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.reportedId,
          kind: 'p2p.remark_case.opened',
          titleKey: 'notify.p2p.remark_case.opened.title',
          bodyKey: 'notify.p2p.remark_case.opened.body',
          params: { caseId: payload.caseId, tradeId: payload.tradeId },
          href: `/p2p/orders/${payload.tradeId}`,
          severity: 'info',
          sourceSubject: p2pRemarkCaseOpened.subject,
          sourceIdempotencyKey: `${payload.caseId}:reported`,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'kycApproved', kycApproved.subject, 'notify-kyc-approved', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'identity.kyc.approved',
          titleKey: 'notify.identity.kyc.approved.title',
          bodyKey: 'notify.identity.kyc.approved.body',
          params: { tier: payload.tier, jurisdiction: payload.jurisdiction },
          href: '/verification',
          severity: 'action',
          sourceSubject: kycApproved.subject,
          sourceIdempotencyKey: `${payload.userId}:${payload.tier}`,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'securityFactorChanged', securityFactorChanged.subject, 'notify-security-factor-changed', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: `identity.security.${payload.change}`,
          titleKey: FACTOR_CHANGED_TITLE_KEYS[payload.change],
          bodyKey:
            payload.change === 'password_changed'
              ? 'notify.identity.security.password_changed.body'
              : payload.change === 'new_device'
                ? 'notify.identity.security.new_device.body'
                : payload.change === 'api_key_revoked'
                  ? 'notify.identity.security.api_key_revoked.body'
                  : 'notify.identity.security.factor_changed.body',
          params: { noticeKey: payload.noticeKey },
          href: '/uc/safe',
          severity: 'action',
          sourceSubject: securityFactorChanged.subject,
          sourceIdempotencyKey: payload.noticeKey,
          outOfApp: false,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'rankUpdated', rankUpdated.subject, 'notify-rank-updated', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'identity.rank.updated',
          titleKey: 'notify.identity.rank.updated.title',
          bodyKey: 'notify.identity.rank.updated.body',
          params: { rank: payload.rank, previousRank: payload.previousRank, xp: payload.xp },
          href: '/uc/account',
          severity: 'action',
          sourceSubject: rankUpdated.subject,
          sourceIdempotencyKey: `${payload.userId}:${payload.previousRank}:${payload.rank}`,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'stakeCreated', stakeCreated.subject, 'notify-stake-created', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'token.stake.created',
          titleKey: 'notify.token.stake.created.title',
          bodyKey: 'notify.token.stake.created.body',
          params: { stakeId: payload.stakeId, amount: payload.amount, tier: payload.tier, unlocksAt: payload.unlocksAt },
          href: null,
          severity: 'info',
          sourceSubject: stakeCreated.subject,
          sourceIdempotencyKey: payload.stakeId,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'bankMarginCalled', bankMarginCalled.subject, 'notify-bank-margin-called', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'bank.margin_call',
          titleKey: 'notify.bank.margin_call.title',
          bodyKey: 'notify.bank.margin_call.body',
          params: {
            loanId: payload.loanId,
            ltvBps: payload.ltvBps,
            cureCollateralAmount: payload.cureCollateralAmount,
            collateralAssetId: payload.collateralAssetId,
            graceExpiresAt: payload.graceExpiresAt,
            calledAt: payload.calledAt,
            sequence: payload.sequence,
          },
          href: `/bank/loans/detail?loan=${encodeURIComponent(payload.loanId)}`,
          severity: 'critical',
          sourceSubject: bankMarginCalled.subject,
          sourceIdempotencyKey: `${payload.loanId}:${payload.sequence}`,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'agentActionRejected', agentActionRejected.subject, 'notify-agent-action-rejected', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'agents.action.rejected',
          titleKey: 'notify.agents.action.rejected.title',
          bodyKey: 'notify.agents.action.rejected.body',
          params: {
            refusalCode: payload.refusalCode,
            tool: payload.tool ?? '—',
            task: payload.task ?? '—',
            sessionId: payload.sessionId,
            agentId: payload.agentId,
          },
          href: agentPage(payload.agentId),
          severity: 'action',
          sourceSubject: agentActionRejected.subject,
          sourceIdempotencyKey: `${payload.sessionId}:${payload.sequence}`,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'agentActionCompleted', agentActionCompleted.subject, 'notify-agent-action-completed', async (payload) => {
      if (!agentCompletedPolicy.kinds.includes(payload.kind)) return;

      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'agents.action.completed',
          titleKey: 'notify.agents.action.completed.title',
          bodyKey: 'notify.agents.action.completed.body',
          params: {
            kind: payload.kind,
            task: payload.task ?? '—',
            tool: payload.tool ?? '—',
            sessionId: payload.sessionId,
            agentId: payload.agentId,
            sequence: payload.sequence,
          },
          href: agentPage(payload.agentId),
          severity: agentCompletedPolicy.severity,
          sourceSubject: agentActionCompleted.subject,
          sourceIdempotencyKey: `${payload.sessionId}:${payload.sequence}`,
          outOfApp: false,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'personalRequestCreated', personalRequestCreated.subject, 'notify-personal-request-created', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.payerUserId,
          kind: 'pay.request_created',
          titleKey: 'notify.pay.request_created.title',
          bodyKey: 'notify.pay.request_created.body',
          params: {
            payeeHandle: payload.payeeHandle,
            amount: payload.amount,
            assetId: payload.assetId,
            note: payload.note ?? '',
            expiresAt: payload.expiresAt,
            requestId: payload.requestId,
            sequence: payload.sequence,
          },
          href: `/pay/request/${payload.requestId}`,
          severity: 'action',
          sourceSubject: personalRequestCreated.subject,
          sourceIdempotencyKey: `${payload.requestId}:${payload.sequence}`,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'personalRequestSettled', personalRequestSettled.subject, 'notify-personal-request-settled', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.payeeUserId,
          kind: 'pay.request_paid',
          titleKey: 'notify.pay.request_paid.title',
          bodyKey: 'notify.pay.request_paid.body',
          params: {
            payerHandle: payload.payerHandle,
            amount: payload.amount,
            assetId: payload.assetId,
            requestId: payload.requestId,
            ledgerTxId: payload.ledgerTxId,
          },
          href: `/pay/request/${payload.requestId}`,
          severity: 'info',
          sourceSubject: personalRequestSettled.subject,
          sourceIdempotencyKey: payload.requestId,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'personalTransferPosted', personalTransferPosted.subject, 'notify-personal-transfer-posted', async (payload) => {
      const common = {
        params: {
          amount: payload.amount,
          assetId: payload.assetId,
          transferId: payload.transferId,
          ledgerTxId: payload.ledgerTxId,
          partnerMoveId: payload.partnerMoveId ?? null,
        },
        href: '/money/activity?tab=transfers',
        severity: 'info' as const,
        sourceSubject: personalTransferPosted.subject,
        sourceIdempotencyKey: payload.transferId,
      };
      const received =
        payload.recipientUserId === payload.senderUserId
          ? null
          : await notify.create({
              ...common,
              userId: payload.recipientUserId,
              kind: 'pay.transfer_received',
              titleKey: 'notify.pay.transfer_received.title',
              bodyKey: 'notify.pay.transfer_received.body',
            });
      const sent = await notify.create({
        ...common,
        userId: payload.senderUserId,
        kind: 'pay.transfer_sent',
        titleKey: 'notify.pay.transfer_sent.title',
        bodyKey: 'notify.pay.transfer_sent.body',
      });
      nakIfRetryable(...(received ? [received, sent] : [sent]));
    }),
  );

  attachments.push(
    await attach(bus, 'copySkipped', copySkipped.subject, 'notify-copy-skipped', async (payload) => {
      if (payload.reason === 'paused' || payload.reason === 'stopped') return;
      nakIfRetryable(
        await notify.create({
          userId: payload.followerId,
          kind: 'trade.copy.skipped',
          titleKey: 'notify.trade.copy_skipped.title',
          bodyKey: `notify.trade.copy_skipped.body.${payload.reason}`,
          params: { followId: payload.followId, leaderFillId: payload.leaderFillId },
          href: null,
          severity: 'action',
          sourceSubject: copySkipped.subject,
          sourceIdempotencyKey: `${payload.followId}:${payload.leaderFillId}`,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'copyStopped', copyStopped.subject, 'notify-copy-stopped', async (payload) => {
      const variant = payload.reason === 'follower' && payload.closeOnly ? 'follower_close_only' : payload.reason;
      nakIfRetryable(
        await notify.create({
          userId: payload.followerId,
          kind: 'trade.copy.stopped',
          titleKey: 'notify.trade.copy_stopped.title',
          bodyKey: `notify.trade.copy_stopped.body.${variant}`,
          params: { followId: payload.followId },
          href: null,
          severity: payload.reason === 'follower' ? 'info' : 'action',
          sourceSubject: copyStopped.subject,
          sourceIdempotencyKey: `${payload.followId}:${payload.closeOnly}`,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'recurringBuySuspended', recurringBuySuspended.subject, 'notify-recurring-buy-suspended', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'trade.recurring_buy.suspended',
          titleKey: 'notify.trade.recurring_buy_suspended.title',
          bodyKey: 'notify.trade.recurring_buy_suspended.body',
          params: { ruleId: payload.ruleId, asset: payload.asset, amount: payload.amount, free: payload.free },
          href: '/wallet/venue',
          severity: 'action',
          sourceSubject: recurringBuySuspended.subject,
          sourceIdempotencyKey: `${payload.ruleId}:${payload.slot}`,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'agentUsageAlertCrossed', agentUsageAlertCrossed.subject, 'notify-agent-usage-alert', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'agents.usage_alert.crossed',
          titleKey: 'notify.agents.usage_alert.crossed.title',
          bodyKey: 'notify.agents.usage_alert.crossed.body',
          params: { amount: payload.spent, alertAt: payload.alertAt, asset: payload.assetId, month: payload.month },
          href: agentPage(payload.agentId),
          severity: 'action',
          sourceSubject: agentUsageAlertCrossed.subject,
          sourceIdempotencyKey: payload.alertKey,
          outOfApp: payload.email,
          ...(payload.email ? { askedChannels: ['email' as const], onlyAsked: true } : {}),
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'agentAlertFired', agentAlertFired.subject, 'notify-agent-alert-fired', async (payload) => {
      const percent = payload.measure !== 'cost';
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'agents.alert.fired',
          titleKey: 'notify.agents.alert.fired.title',
          bodyKey: 'notify.agents.alert.fired.body',
          params: {
            rule: payload.ruleName,
            measure: ALERT_MEASURE_WORDS[payload.measure],
            value: percent ? `${payload.value}%` : payload.value,
            threshold: percent ? `${payload.threshold}%` : payload.threshold,
            from: payload.windowStart,
            to: payload.windowEnd,
          },
          href: null,
          severity: 'action',
          sourceSubject: agentAlertFired.subject,
          sourceIdempotencyKey: payload.alertKey,
          outOfApp: true,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'agentApprovalRequested', agentApprovalRequested.subject, 'notify-agent-approval-requested', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'agents.approval.requested',
          titleKey: APPROVAL_REQUESTED_TITLE_KEYS[payload.tool] ?? 'notify.agents.approval.requested.title',
          bodyKey: 'notify.agents.approval.requested.body',
          params: { tool: payload.tool, requestId: payload.requestId, agentId: payload.agentId, expiresAt: payload.expiresAt },
          href: agentPage(payload.agentId),
          severity: 'action',
          sourceSubject: agentApprovalRequested.subject,
          sourceIdempotencyKey: payload.requestId,
          outOfApp: true,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'agentRunCompleted', agentRunCompleted.subject, 'notify-agent-run-completed', async (payload) => {
      const asked = payload.notice === 'inapp' ? null : payload.notice;
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'agents.run.completed',
          titleKey: 'notify.agents.run.completed.title',
          bodyKey: 'notify.agents.run.completed.body',
          params: { runId: payload.runId, agentId: payload.agentId, finishedAt: payload.finishedAt },
          href: agentPage(payload.agentId),
          severity: 'info',
          sourceSubject: agentRunCompleted.subject,
          sourceIdempotencyKey: payload.runId,
          outOfApp: asked !== null,
          ...(asked ? { askedChannels: [asked], onlyAsked: true } : {}),
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'payDepositCreditPosted', payDepositCreditPosted.subject, 'notify-pay-deposit-credit-posted', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: DEPOSIT_CREDITED_KIND,
          titleKey: DEPOSIT_CREDITED_TITLE_KEY,
          bodyKey: DEPOSIT_CREDITED_BODY_KEY,
          params: {
            amount: payload.amount,
            asset: payload.assetId,
            networkId: payload.networkId,
            depositId: payload.depositId,
            txHash: payload.txHash,
            ledgerTxId: payload.ledgerTxId,
          },
          href: `/uc/recharge?asset=${encodeURIComponent(payload.assetId)}&network=${encodeURIComponent(payload.networkId)}`,
          severity: 'info',
          sourceSubject: payDepositCreditPosted.subject,
          sourceIdempotencyKey: payload.depositId,
          outOfApp: false,
        }),
      );
    }),
  );

  const standingOrder = (payload: { userId: string; scheduleId: string; occurrence: number; amount: string; assetId: string }) => ({
    userId: payload.userId,
    href: '/bank/transfers',
    sourceIdempotencyKey: `${payload.scheduleId}:${payload.occurrence}`,
    params: { scheduleId: payload.scheduleId, occurrence: String(payload.occurrence), amount: payload.amount, assetId: payload.assetId },
  });

  attachments.push(
    await attach(bus, 'bankScheduledReminder', bankScheduledReminder.subject, 'notify-bank-scheduled-reminder', async (payload) => {
      if (Date.parse(payload.dueAt) <= Date.now()) return;
      const base = standingOrder(payload);
      nakIfRetryable(
        await notify.create({
          ...base,
          kind: 'bank.scheduled_reminder',
          titleKey: 'notify.bank.scheduled_reminder.title',
          bodyKey: 'notify.bank.scheduled_reminder.body',
          params: { ...base.params, dueAt: payload.dueAt, dueDate: payload.dueAt.slice(0, 10), leadHours: String(payload.leadHours) },
          severity: 'info',
          sourceSubject: bankScheduledReminder.subject,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'bankScheduledFailed', bankScheduledFailed.subject, 'notify-bank-scheduled-failed', async (payload) => {
      const base = standingOrder(payload);
      nakIfRetryable(
        await notify.create({
          ...base,
          kind: 'bank.scheduled_failed',
          titleKey: 'notify.bank.scheduled_failed.title',
          bodyKey: 'notify.bank.scheduled_failed.body',
          params: { ...base.params, reasonCode: payload.reasonCode, failedAt: payload.failedAt },
          severity: 'action',
          sourceSubject: bankScheduledFailed.subject,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'ledgerFreezeUpdated', ledgerFreezeUpdated.subject, 'notify-ledger-freeze-updated', async (payload) => {
      await noticeFreezeChange(notify, { frozen: payload.frozen, changedAt: payload.changedAt });
    }),
  );

  attachments.push(
    await attach(bus, 'venueDelistingScheduled', venueDelistingScheduled.subject, 'notify-venue-delisting', async (payload) => {
      await noticeVenueDelisting(notify, { symbol: payload.symbol, delistsAt: payload.delistsAt, noticeKey: payload.noticeKey });
    }),
  );

  attachments.push(
    await attach(bus, 'venueRiskAlerted', venueRiskAlerted.subject, 'notify-venue-risk-alert', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: `trade.risk.${payload.kind}`,
          titleKey: `notify.trade.risk.${payload.kind}.title`,
          bodyKey: `notify.trade.risk.${payload.kind}.body`,
          params: {
            symbol: payload.symbol,
            asset: payload.asset,
            level: payload.level,
            margin: payload.marginWithResult,
            ratio: payload.marginRatio ?? '',
            asked: payload.asked ?? '',
          },
          href: '/trade/positions',
          severity: 'action',
          sourceSubject: venueRiskAlerted.subject,
          sourceIdempotencyKey: payload.alertKey,
          outOfApp: true,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'venueBalanceChanged', venueBalanceChanged.subject, 'notify-venue-deposit', async (payload) => {
      if (payload.source !== 'deposit' || !VENUE_DEPOSIT_AMOUNT.test(payload.change)) return;
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: VENUE_DEPOSIT_KIND,
          titleKey: 'notify.trade.venue.deposit.title',
          bodyKey: 'notify.trade.venue.deposit.body',
          params: { amount: payload.change, asset: payload.asset, venueId: payload.venueId, total: payload.total },
          href: '/wallet/venue',
          severity: 'info',
          sourceSubject: venueBalanceChanged.subject,
          sourceIdempotencyKey: payload.changeId,
          outOfApp: false,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'venueMarginUseWarned', venueMarginUseWarned.subject, 'notify-venue-margin-use', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'trade.margin_use',
          titleKey: payload.test ? 'notify.trade.margin_use.title_test' : 'notify.trade.margin_use.title',
          bodyKey: 'notify.trade.margin_use.body',
          params: {
            level: payload.level,
            use: payload.marginUse,
            used: payload.marginUsed,
            value: payload.accountValue,
            asset: payload.asset,
          },
          href: '/trade/positions',
          severity: 'action',
          sourceSubject: venueMarginUseWarned.subject,
          sourceIdempotencyKey: payload.alertKey,
          outOfApp: true,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'venueOrderFilled', venueOrderFilled.subject, 'notify-venue-order-filled', async (payload) => {
      const { exit, result, fee, asset, stillOpen } = payload;
      const what = exit ? (`venue_exit.${exit.as}` as const) : 'venue_fill';
      const outcome =
        result !== undefined && fee !== undefined && asset !== undefined && stillOpen !== undefined
          ? { result, fee, asset, stillOpen }
          : null;
      const ending = /[1-9]/.test(outcome?.stillOpen ?? '') ? 'open' : 'closed';
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'trade.fill',
          titleKey: payload.test ? `notify.trade.${what}.title_test` : `notify.trade.${what}.title`,
          bodyKey: outcome ? `notify.trade.venue_fill.body_${ending}` : 'notify.trade.fill.body',
          params: {
            symbol: payload.symbol,
            marketId: payload.symbol,
            side: payload.side,
            price: payload.price,
            qty: payload.amount,
            ...(exit ? { exit: exit.as } : {}),
            ...(exit?.trigger ? { trigger: exit.trigger } : {}),
            ...outcome,
          },
          href: payload.market === 'perpetual' ? '/trade/positions' : '/wallet/venue',
          severity: 'info',
          sourceSubject: venueOrderFilled.subject,
          sourceIdempotencyKey: payload.fillKey,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'walletArrivalConfirmed', walletArrivalConfirmed.subject, 'notify-wallet-arrival-confirmed', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'wallet.received',
          titleKey: payload.test ? 'notify.wallet.received.title_test' : 'notify.wallet.received.title',
          bodyKey: 'notify.wallet.received.body',
          params: { amount: payload.amount, asset: payload.asset, txHash: payload.txHash },
          href: '/wallet/venue',
          severity: 'info',
          sourceSubject: walletArrivalConfirmed.subject,
          sourceIdempotencyKey: payload.transferKey,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'venueProfitLockReady', venueProfitLockReady.subject, 'notify-venue-profit-lock', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'trade.profit_lock.ready',
          titleKey: 'notify.trade.profit_lock.ready.title',
          bodyKey: 'notify.trade.profit_lock.ready.body',
          params: {
            profit: payload.profit,
            target: payload.target,
            share: payload.share,
            amount: payload.amount,
            asset: payload.asset,
            address: payload.coldWallet,
          },
          href: '/wallet/venue',
          severity: 'action',
          sourceSubject: venueProfitLockReady.subject,
          sourceIdempotencyKey: payload.offerKey,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'venueExitFailed', venueExitFailed.subject, 'notify-venue-exit-failed', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: `trade.exit_failed.${payload.kind}`,
          titleKey: `notify.trade.exit_failed.${payload.kind}.title`,
          bodyKey: `notify.trade.exit_failed.${payload.kind}.body`,
          params: { symbol: payload.symbol, price: payload.triggerPrice, amount: payload.unprotected },
          href: '/trade/futures',
          severity: 'action',
          sourceSubject: venueExitFailed.subject,
          sourceIdempotencyKey: payload.exitKey,
          outOfApp: true,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'supportTicketResolved', supportTicketResolved.subject, 'notify-support-ticket-resolved', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'support.rate_request',
          titleKey: 'notify.support.rate_request.title',
          bodyKey: 'notify.support.rate_request.body',
          params: { ticketId: payload.ticketId },
          href: '/support',
          severity: 'info',
          sourceSubject: supportTicketResolved.subject,
          sourceIdempotencyKey: payload.ticketId,
        }),
      );
    }),
  );

  attachments.push(
    await attach(bus, 'quantOrderFilled', quantOrderFilled.subject, 'notify-quant-order-filled', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: QUANT_FILL_KIND,
          titleKey: 'notify.quant.fill.title',
          bodyKey: 'notify.quant.fill.body',
          params: {
            message: payload.message,
            strategyId: payload.strategyId,
            strategyVersion: String(payload.strategyVersion),
            runId: payload.runId,
            alertId: payload.alertId,
            mode: payload.mode,
            symbol: payload.symbol,
            side: payload.side,
            qty: payload.qty,
            price: payload.price,
            filledAt: payload.filledAt,
          },
          href: null,
          severity: 'info',
          sourceSubject: quantOrderFilled.subject,
          sourceIdempotencyKey: payload.eventId,
          outOfApp: payload.channels.length > 0,
          ...(payload.channels.length > 0 ? { askedChannels: payload.channels, onlyAsked: true } : {}),
        }),
      );
    }),
  );

  const feed = options.reconAlertFeed ?? new MemoryReconAlertFeedStore();
  const now = options.now ?? (() => new Date());
  attachments.push(
    await attach(
      bus,
      'coreOpsReconciliationAlertOpened',
      coreOpsReconciliationAlertOpened.subject,
      'notify-recon-alert-opened',
      async (p, env) => {
        await feed.record(reconFeed.opened(p, env.idempotencyKey), now());
      },
    ),
  );
  attachments.push(
    await attach(
      bus,
      'coreOpsReconciliationAlertUpdated',
      coreOpsReconciliationAlertUpdated.subject,
      'notify-recon-alert-updated',
      async (p, env) => {
        await feed.record(reconFeed.updated(p, env.idempotencyKey), now());
      },
    ),
  );
  attachments.push(
    await attach(
      bus,
      'coreOpsReconciliationAlertResolved',
      coreOpsReconciliationAlertResolved.subject,
      'notify-recon-alert-resolved',
      async (p, env) => {
        await feed.record(reconFeed.resolved(p, env.idempotencyKey), now());
      },
    ),
  );
  attachments.push(
    await attach(
      bus,
      'coreOpsReconciliationAlertAccepted',
      coreOpsReconciliationAlertAccepted.subject,
      'notify-recon-alert-accepted',
      async (p, env) => {
        await feed.record(reconFeed.accepted(p, env.idempotencyKey), now());
      },
    ),
  );

  if (attachments.length !== notifyEventConsumerCount()) {
    throw new Error(`notify event-wiring drift: attached ${attachments.length} consumers, matrix has ${notifyEventConsumerCount()}`);
  }

  return {
    subscriptions: attachments.map((a) => a.subscription).filter((s): s is Subscription => s !== null),
    pending: attachments.map((a) => a.pending).filter((p): p is PendingConsumer => p !== null),
  };
}
