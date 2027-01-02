import {
  personalTransferPosted,
  billExpired,
  billToNewPayee,
  otherShopNumber,
  shopRefundAsked,
  moneyNotice,
  payDepositCreditPosted,
  coreOpsReconciliationAlertAccepted,
  coreOpsReconciliationAlertOpened,
  coreOpsReconciliationAlertResolved,
  coreOpsReconciliationAlertUpdated,
  followLookCompleted,
  supportTicketResolved,
  fillSettled,
  kycApproved,
  ledgerFreezeUpdated,
  venueDelistingScheduled,
  venueRiskAlerted,
  venueMarginUseWarned,
  venueOrderFilled,
  venueCopyClosed,
  walletArrivalConfirmed,
  venueProfitLockReady,
  venueExitFailed,
  venueUrgentNotice,
  venueUnwatched,
  venueWalkAwayBroken,
  venueLoanNear,
  venueLoanSold,
  venueOrderStays,
  strategyPermissionEnds,
  strategyRunEnded,
  venueAutoTopUpEnded,
  venueBalanceChanged,
  orderUpdated,
  positionUpdated,
  protocolProtectedAccountWarned,
  rankUpdated,
  securityFactorChanged,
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
import { MemoryReconAlertFeedStore, type ReconAlertFeedStore } from './reconciliation-alert-feed/feed.js';
import { DEPOSIT_CREDITED_BODY_KEY, DEPOSIT_CREDITED_KIND, DEPOSIT_CREDITED_TITLE_KEY } from './deposit-credit-notice.js';
import type { CreateResult, NotifyService } from './notify-service.js';
import type { Severity } from './store.js';

/** Never rounded, and never fewer than two places. */
const inDollars = (amount: string): string => {
  const cents = /\.\d$/.test(amount) ? `${amount}0` : amount.includes('.') ? amount : `${amount}.00`;
  return cents.replace(/\B(?=(\d{3})+\.)/g, ',');
};
const sinceWhen = (at: string) => {
  const holdsFrom = at.slice(0, 16).replace('T', ' ');
  return { holdsFrom, from: `${holdsFrom} (UTC)`, fromAt: at };
};
const VENUE_DEPOSIT_KIND = 'trade.venue.deposit';
const VENUE_DEPOSIT_AMOUNT = /^(?!0+(?:\.0+)?$)\d+(?:\.\d+)?$/;

/** Where the loan stands and is paid back (`visitAt` in the app). */
const LOAN_PAGE = '/my/borrow';

function urgentNoticeTitleKey(payload: PayloadOf<'venueUrgentNotice'>): string {
  if (payload.danger === 'forced_close') return `notify.trade.urgent.forced_close.title${payload.worse ? '_nearer' : ''}`;
  return `notify.trade.urgent.${payload.danger}.title_${payload.side}`;
}

/** The page of one idea that trades by itself, or of a copied trader, which trades in every market (`*`). `visitAt` in the app reads these addresses. */
const runPage = ({ runId, symbol }: { readonly runId: string; readonly symbol: string }): string =>
  symbol === '*' ? `/follow?copy=${runId}` : `/lab?run=${runId}`;
/** "Is being closed" only while a trade of it is. Where nobody could say, the message sends them to look. */
function runEndedBodyKey({ reason, exposure }: PayloadOf<'strategyRunEnded'>): MessageKey {
  const body = `notify.trade.strategy_run.ended.body_${reason}` as const;
  return !exposure || exposure.state === 'unknown' ? body : `${body}_${exposure.state}`;
}

function urgentNoticeBodyKey(payload: PayloadOf<'venueUrgentNotice'>): string {
  const most = payload.costIsMost === true ? '_most' : '';
  if (payload.danger === 'forced_close') {
    if (payload.distancePct === '0') return `notify.trade.urgent.forced_close.body_at${payload.cost === null ? '' : '_most'}`;
    return payload.cost !== null && payload.basis === 'liquidation'
      ? `notify.trade.urgent.forced_close.body_liquidation${most}`
      : 'notify.trade.urgent.forced_close.body_unread';
  }
  if (payload.cost === null || payload.basis === 'unread') {
    return `notify.trade.urgent.${payload.danger}.body_unread_${payload.side}`;
  }
  if (payload.basis === 'worst_day') {
    return payload.danger === 'no_stop'
      ? `notify.trade.urgent.no_stop.body_worst_day${most}`
      : `notify.trade.urgent.${payload.danger}.body_worst_day_${payload.side}${most}`;
  }
  return `notify.trade.urgent.${payload.danger}.body_ten_pct_${payload.side}${most}`;
}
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

const FACTOR_CHANGED_TITLE_KEYS: Record<PayloadOf<'securityFactorChanged'>['change'], MessageKey> = {
  totp_added: 'notify.identity.security.totp_added.title',
  totp_removed: 'notify.identity.security.totp_removed.title',
  totp_replaced: 'notify.identity.security.totp_replaced.title',
  recovery_codes_renewed: 'notify.identity.security.recovery_codes_renewed.title',
  passkey_added: 'notify.identity.security.passkey_added.title',
  passkey_removed: 'notify.identity.security.passkey_removed.title',
  signin_method_added: 'notify.identity.security.signin_method_added.title',
  signin_method_removed: 'notify.identity.security.signin_method_removed.title',
  passkey_step_on: 'notify.identity.security.passkey_step_on.title',
  passkey_step_off: 'notify.identity.security.passkey_step_off.title',
  password_changed: 'notify.identity.security.password_changed.title',
  new_device: 'notify.identity.security.new_device.title',
  api_key_revoked: 'notify.identity.security.api_key_revoked.title',
  wallet_recovery_started: 'notify.identity.security.wallet_recovery_started.title',
  wallet_recovery_stopped: 'notify.identity.security.wallet_recovery_stopped.title',
  wallet_recovery_done: 'notify.identity.security.wallet_recovery_done.title',
};

export interface SubscribeOptions {
  readonly positionNotify?: PositionNotifyPolicy;
  readonly orderNotify?: OrderTerminalNotifyPolicy;
  readonly reconAlertFeed?: ReconAlertFeedStore;
  readonly now?: () => Date;
}

const UTC_MINUTE = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' });
const utcMinute = (iso: string): string => `${UTC_MINUTE.format(new Date(iso))} UTC`;

/** Where the owner sees what was asked for, with the button that stops it. Which of their accounts it is about the page finds itself: an address never travels. */
const PROTECTED_PAGE = '/uc/account?kept=protect';
/** The account isn't on that page any more, so the message itself says what to do. */
const ELSEWHERE: ReadonlySet<string> = new Set(['owner_changed', 'unfollowed', 'left_out']);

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

/** Of something that can cost somebody everything: a database that is away for an hour mustn't be the end of it. The tries come 8 seconds apart. */
const A_DAY_OF_TRIES = 10_800;

async function attach<K extends EventName>(
  bus: EventBus,
  event: K,
  subject: string,
  durable: string,
  handler: Handler<K>,
  maxDeliver?: number,
): Promise<Attachment> {
  try {
    return { subscription: await bus.subscribe(event, handler, { durable, ...(maxDeliver && { maxDeliver }) }), pending: null };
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
  const pendingAttachments: Promise<Attachment>[] = [];
  const positionPolicy = options.positionNotify ?? DEFAULT_POSITION_NOTIFY_POLICY;
  const orderPolicy = options.orderNotify ?? DEFAULT_ORDER_TERMINAL_NOTIFY_POLICY;

  pendingAttachments.push(
    attach(bus, 'fillSettled', fillSettled.subject, 'notify-fill-settled', async (payload) => {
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

  pendingAttachments.push(
    attach(bus, 'orderUpdated', orderUpdated.subject, 'notify-order-updated', async (payload) => {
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

  pendingAttachments.push(
    attach(bus, 'positionUpdated', positionUpdated.subject, 'notify-position-updated', async (payload) => {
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

  pendingAttachments.push(
    attach(bus, 'kycApproved', kycApproved.subject, 'notify-kyc-approved', async (payload) => {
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

  pendingAttachments.push(
    attach(bus, 'securityFactorChanged', securityFactorChanged.subject, 'notify-security-factor-changed', async (payload) => {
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
                  : payload.change === 'wallet_recovery_started'
                    ? 'notify.identity.security.wallet_recovery_started.body'
                    : payload.change === 'wallet_recovery_stopped'
                      ? 'notify.identity.security.wallet_recovery_stopped.body'
                      : payload.change === 'wallet_recovery_done'
                        ? 'notify.identity.security.wallet_recovery_done.body'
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

  pendingAttachments.push(
    attach(bus, 'rankUpdated', rankUpdated.subject, 'notify-rank-updated', async (payload) => {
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

  pendingAttachments.push(
    attach(bus, 'personalTransferPosted', personalTransferPosted.subject, 'notify-personal-transfer-posted', async (payload) => {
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

  pendingAttachments.push(
    attach(bus, 'billToNewPayee', billToNewPayee.subject, 'notify-bill-new-payee', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'bank.bill.new_payee',
          titleKey: 'notify.bank.bill_new_payee.title',
          bodyKey: 'notify.bank.bill_new_payee.body',
          params: {
            billId: payload.billId,
            name: payload.name,
            amount: inDollars(payload.amount),
            assetId: payload.assetId,
            leavesAt: sinceWhen(payload.leavesAt).holdsFrom,
            ...sinceWhen(payload.leavesAt),
          },
          // The page where one press stops it.
          href: `/my/pay/stop/${payload.billId}`,
          severity: 'action',
          sourceSubject: billToNewPayee.subject,
          sourceIdempotencyKey: `${payload.billId}:${payload.setUpAt}`,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'otherShopNumber', otherShopNumber.subject, 'notify-other-shop-number', async ({ userId, name, number, yours }) => {
      nakIfRetryable(
        await notify.create({
          userId,
          kind: 'bank.shop.other_number',
          titleKey: 'notify.bank.shop_other_number.title',
          bodyKey: 'notify.bank.shop_other_number.body',
          params: { name, number: number.slice(-4), yours: yours.slice(-4) },
          href: '/my/shop',
          severity: 'action',
          sourceSubject: otherShopNumber.subject,
          sourceIdempotencyKey: `${userId}:${number}`,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'shopRefundAsked', shopRefundAsked.subject, 'notify-shop-refund-asked', async (payload) => {
      const { askId, userId, saleId, cashier, amount, dollars } = payload;
      nakIfRetryable(
        await notify.create({
          userId,
          kind: 'bank.shop.refund_asked',
          titleKey: 'notify.bank.shop_refund_asked.title',
          bodyKey: 'notify.bank.shop_refund_asked.body',
          params: { cashier, amount, saleId, dollars: dollars ? 'yes' : 'no' },
          href: `/my/${dollars ? 'till' : 'shop'}/${saleId}`,
          severity: 'action',
          sourceSubject: shopRefundAsked.subject,
          sourceIdempotencyKey: askId,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'billExpired', billExpired.subject, 'notify-bill-expired', async ({ billId, userId, scheduled }) => {
      nakIfRetryable(
        await notify.create({
          userId,
          kind: 'bank.bill.missed',
          titleKey: scheduled ? 'notify.bank.bill_missed.title' : 'notify.bank.bill_missed.now.title',
          bodyKey: 'notify.bank.bill_missed.body',
          params: {},
          href: `/my/pay/invoice/${billId}`,
          severity: 'action',
          sourceSubject: billExpired.subject,
          sourceIdempotencyKey: billId,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'moneyNotice', moneyNotice.subject, 'notify-money-notice', async ({ noticeKey, userId, kind, amount, holdsFrom }) => {
      const sells = kind === 'paid_into_asked' || kind === 'paid_into_counts' || kind === 'links_paused';
      const guards = sells || kind === 'higher_limit' || kind === 'payments_on';
      const named = guards ? `money.guard.${kind}` : `money.${kind}`;
      nakIfRetryable(
        await notify.create({
          userId,
          kind: named,
          titleKey: `notify.${named}.title`,
          bodyKey: kind === 'higher_limit' && amount === null ? 'notify.money.guard.no_limit.body' : `notify.${named}.body`,
          params: {
            ...(amount === null ? {} : { amount: inDollars(amount) }),
            // `from` is how the words name that time, and `fromAt` the time itself: a device and the app put their own there.
            ...(holdsFrom === null ? {} : sinceWhen(holdsFrom)),
          },
          // The page where one press stops it.
          href: sells ? '/my/get-paid/into' : guards ? '/my/limits' : kind === 'card_asks' ? '/my/card' : '/money/activity',
          severity: guards || kind === 'card_asks' ? 'action' : 'info',
          sourceSubject: moneyNotice.subject,
          sourceIdempotencyKey: noticeKey,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'followLookCompleted', followLookCompleted.subject, 'notify-follow-look-completed', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: `follow.look.${payload.outcome}`,
          titleKey: `notify.follow.look.${payload.outcome}.title`,
          bodyKey: `notify.follow.look.${payload.outcome}.body`,
          params: { lookId: payload.lookId, askedAt: payload.askedAt },
          href: `/follow?look=${payload.lookId}`,
          severity: 'info',
          sourceSubject: followLookCompleted.subject,
          sourceIdempotencyKey: payload.lookId,
          outOfApp: true,
          askedChannels: ['push'],
          onlyAsked: true,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'payDepositCreditPosted', payDepositCreditPosted.subject, 'notify-pay-deposit-credit-posted', async (payload) => {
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
          href: null,
          severity: 'info',
          sourceSubject: payDepositCreditPosted.subject,
          sourceIdempotencyKey: payload.depositId,
          outOfApp: false,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'ledgerFreezeUpdated', ledgerFreezeUpdated.subject, 'notify-ledger-freeze-updated', async (payload) => {
      await noticeFreezeChange(notify, { frozen: payload.frozen, changedAt: payload.changedAt });
    }),
  );

  pendingAttachments.push(
    attach(bus, 'venueDelistingScheduled', venueDelistingScheduled.subject, 'notify-venue-delisting', async (payload) => {
      await noticeVenueDelisting(notify, { symbol: payload.symbol, delistsAt: payload.delistsAt, noticeKey: payload.noticeKey });
    }),
  );

  pendingAttachments.push(
    attach(bus, 'venueRiskAlerted', venueRiskAlerted.subject, 'notify-venue-risk-alert', async (payload) => {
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

  pendingAttachments.push(
    attach(bus, 'venueBalanceChanged', venueBalanceChanged.subject, 'notify-venue-deposit', async (payload) => {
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

  pendingAttachments.push(
    attach(bus, 'venueMarginUseWarned', venueMarginUseWarned.subject, 'notify-venue-margin-use', async (payload) => {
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

  pendingAttachments.push(
    attach(bus, 'venueOrderFilled', venueOrderFilled.subject, 'notify-venue-order-filled', async (payload) => {
      const { exit, result, fee, asset, stillOpen, orderKey, fills, spread } = payload;
      const what = exit ? (`venue_exit.${exit.as}` as const) : 'venue_fill';
      const titleSuffix =
        exit?.as === 'stop_loss'
          ? payload.side === 'sell'
            ? payload.test
              ? 'title_long_test'
              : 'title_long'
            : payload.side === 'buy'
              ? payload.test
                ? 'title_short_test'
                : 'title_short'
              : payload.test
                ? 'title_test'
                : 'title'
          : payload.test
            ? 'title_test'
            : 'title';
      const outcome =
        result !== undefined && fee !== undefined && asset !== undefined && stillOpen !== undefined
          ? { result, fee, asset, stillOpen }
          : null;
      const ending = /[1-9]/.test(outcome?.stillOpen ?? '') ? 'open' : 'closed';
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'trade.fill',
          titleKey: spread ? `notify.trade.spread_fill.title${spread.last ? '_done' : ''}` : `notify.trade.${what}.${titleSuffix}`,
          bodyKey: spread ? 'notify.trade.spread_fill.body' : outcome ? `notify.trade.venue_fill.body_${ending}` : 'notify.trade.fill.body',
          params: {
            symbol: payload.symbol,
            marketId: payload.symbol,
            side: payload.side,
            price: payload.price,
            ...(payload.priceStep ? { priceStep: payload.priceStep } : {}),
            qty: payload.amount,
            ...(exit ? { exit: exit.as } : {}),
            ...(exit?.trigger ? { trigger: exit.trigger } : {}),
            ...outcome,
            ...(spread ? { ofTotal: spread.total, ...(spread.last ? { done: true } : {}) } : {}),
            ...(orderKey && fills
              ? {
                  order: orderKey,
                  ...(asset ? { asset } : {}),
                  fills: fills.map(({ fillId, filledAt, amount, ...one }) => ({
                    id: fillId,
                    at: Date.parse(filledAt),
                    qty: amount,
                    ...one,
                  })),
                }
              : {}),
          },
          href: payload.market === 'perpetual' ? '/trade/positions' : '/wallet/venue',
          severity: 'info',
          sourceSubject: venueOrderFilled.subject,
          sourceIdempotencyKey: payload.fillKey,
          // A piece every half minute for hours: a phone hears of the first one, and of the end.
          firstOnly: spread !== undefined && !spread.last,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'venueCopyClosed', venueCopyClosed.subject, 'notify-venue-copy-closed', async (payload) => {
      await notify.hideGone({
        userId: payload.userId,
        owner: payload.owner,
        since: new Date(payload.copiedAt),
        sourceSubjects: [
          venueOrderFilled,
          venueMarginUseWarned,
          venueRiskAlerted,
          venueExitFailed,
          venueUrgentNotice,
          venueUnwatched,
          venueWalkAwayBroken,
          venueLoanNear,
          venueLoanSold,
          venueOrderStays,
          strategyRunEnded,
          strategyPermissionEnds,
          venueAutoTopUpEnded,
          venueProfitLockReady,
          venueBalanceChanged,
        ].map((event) => event.subject),
      });
    }),
  );

  pendingAttachments.push(
    attach(bus, 'walletArrivalConfirmed', walletArrivalConfirmed.subject, 'notify-wallet-arrival-confirmed', async (payload) => {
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

  pendingAttachments.push(
    attach(
      bus,
      'protocolProtectedAccountWarned',
      protocolProtectedAccountWarned.subject,
      'notify-protected-account-warned',
      async (payload) => {
        nakIfRetryable(
          await notify.create({
            userId: payload.userId,
            // Another name for the owner's, because a phone is told of these alone (`PHONE_KINDS`): nobody else's device hears of an account.
            kind: `protocol.protected_account.${payload.own ? 'own.' : ''}${payload.warning}`,
            titleKey: `notify.protocol.protected_account.${payload.warning}.title`,
            bodyKey: `notify.protocol.protected_account.${payload.warning}.body`,
            params: {
              account: `${payload.account.slice(0, 6)}…${payload.account.slice(-4)}`,
              address: payload.account,
              from: payload.from === null ? '' : utcMinute(payload.from),
              // The moment itself, which the person's own device writes in its own time. Where it can't, the words above stand.
              ...(payload.from === null ? {} : { fromAt: payload.from }),
            },
            href: payload.own && !ELSEWHERE.has(payload.warning) ? PROTECTED_PAGE : null,
            severity: 'critical',
            sourceSubject: protocolProtectedAccountWarned.subject,
            sourceIdempotencyKey: payload.warningKey,
          }),
        );
      },
      A_DAY_OF_TRIES,
    ),
  );

  pendingAttachments.push(
    attach(bus, 'venueProfitLockReady', venueProfitLockReady.subject, 'notify-venue-profit-lock', async (payload) => {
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

  pendingAttachments.push(
    attach(bus, 'venueExitFailed', venueExitFailed.subject, 'notify-venue-exit-failed', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: `trade.exit_failed.${payload.kind}`,
          titleKey: payload.stillTrying
            ? `notify.trade.exit_open.${payload.stillTrying}.title`
            : `notify.trade.exit_failed.${payload.kind}.title`,
          bodyKey: payload.stillTrying
            ? `notify.trade.exit_open.${payload.stillTrying}.body`
            : `notify.trade.exit_failed.${payload.kind}.body`,
          params: {
            symbol: payload.symbol,
            price: payload.triggerPrice,
            amount: payload.unprotected,
            ...(payload.stillTrying ? { trying: payload.stillTrying } : {}),
          },
          href: payload.symbol.endsWith('-PERP') ? '/trade/futures' : `/trade/spot/${encodeURIComponent(payload.symbol)}`,
          severity: 'action',
          sourceSubject: venueExitFailed.subject,
          sourceIdempotencyKey: payload.exitKey,
          outOfApp: true,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'venueAutoTopUpEnded', venueAutoTopUpEnded.subject, 'notify-venue-auto-top-up-ended', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'trade.auto_top_up.ended',
          titleKey: 'notify.trade.auto_top_up.ended.title',
          bodyKey: payload.unanswered ? 'notify.trade.auto_top_up.ended.body_unanswered' : 'notify.trade.auto_top_up.ended.body',
          params: { symbol: payload.symbol, coin: payload.symbol.replace(/^.*:/, '').replace(/-PERP$/, '') },
          href: '/trade/futures',
          severity: 'action',
          sourceSubject: venueAutoTopUpEnded.subject,
          sourceIdempotencyKey: payload.endKey,
          outOfApp: false,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'strategyRunEnded', strategyRunEnded.subject, 'notify-strategy-run-ended', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'trade.strategy_run.ended',
          titleKey: 'notify.trade.strategy_run.ended.title',
          bodyKey: runEndedBodyKey(payload),
          params: { name: payload.name, runId: payload.runId, symbol: payload.symbol },
          href: runPage(payload),
          severity: 'action',
          sourceSubject: strategyRunEnded.subject,
          sourceIdempotencyKey: payload.endKey,
          outOfApp: true,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'strategyPermissionEnds', strategyPermissionEnds.subject, 'notify-strategy-permission-ends', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'trade.strategy_run.permission_ends',
          titleKey: `notify.trade.strategy_run.permission.title_${payload.when}`,
          bodyKey: `notify.trade.strategy_run.permission.body_${payload.when}`,
          params: { name: payload.name, runId: payload.runId, symbol: payload.symbol },
          href: runPage(payload),
          severity: 'action',
          sourceSubject: strategyPermissionEnds.subject,
          sourceIdempotencyKey: payload.noticeKey,
          outOfApp: true,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'venueLoanNear', venueLoanNear.subject, 'notify-venue-loan-near', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'trade.urgent.loan',
          titleKey: `notify.trade.urgent.loan.title${payload.worse ? '_nearer' : ''}`,
          bodyKey: `notify.trade.urgent.loan.body${payload.distancePct === '0' ? '_at' : payload.coin && payload.price ? '' : '_coins'}`,
          params: {
            distancePct: payload.distancePct,
            ...(payload.coin && payload.price ? { coin: payload.coin, price: payload.price } : {}),
            ...(payload.worse ? { worse: payload.worse } : {}),
          },
          href: LOAN_PAGE,
          severity: 'critical',
          sourceSubject: venueLoanNear.subject,
          sourceIdempotencyKey: payload.noticeKey,
          outOfApp: true,
          askedChannels: ['push'],
          onlyAsked: true,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'venueLoanSold', venueLoanSold.subject, 'notify-venue-loan-sold', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'trade.urgent.loan_sold',
          titleKey: 'notify.trade.urgent.loan_sold.title',
          bodyKey: `notify.trade.urgent.loan_sold.body${payload.before === undefined ? '' : '_from'}${payload.owed === '0.00' ? '_over' : ''}`,
          params: {
            amount: payload.sold.map(({ coin, amount }) => `${amount} ${coin}`).join(' and '),
            value: payload.paid,
            ...(payload.before === undefined ? {} : { before: payload.before }),
            left: payload.owed,
            soldAt: payload.soldAt,
          },
          href: LOAN_PAGE,
          severity: 'critical',
          sourceSubject: venueLoanSold.subject,
          sourceIdempotencyKey: payload.noticeKey,
          outOfApp: true,
          askedChannels: ['push'],
          onlyAsked: true,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'venueUnwatched', venueUnwatched.subject, 'notify-venue-unwatched', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'trade.urgent.unwatched',
          titleKey: `notify.trade.urgent.unwatched.title${payload.loan ? '_loan' : ''}`,
          bodyKey: `notify.trade.urgent.unwatched.body${payload.loan ? '_loan' : ''}`,
          params: { minutes: payload.minutes, since: payload.since },
          href: payload.loan ? LOAN_PAGE : '/trade/futures',
          severity: 'action',
          sourceSubject: venueUnwatched.subject,
          sourceIdempotencyKey: payload.noticeKey,
          outOfApp: true,
          askedChannels: ['push'],
          onlyAsked: true,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'venueWalkAwayBroken', venueWalkAwayBroken.subject, 'notify-venue-walk-away', async (payload) => {
      const { what, symbol, coin, side, coins, coveredShare, more, leftAt } = payload;
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'trade.urgent.walk_away',
          titleKey: `notify.trade.urgent.walk_away.${what}.title${coveredShare === null ? '' : '_part'}`,
          bodyKey: `notify.trade.urgent.walk_away.${what}.body${coveredShare === null ? '' : '_part'}`,
          params: {
            symbol,
            coin,
            side,
            coins: coins.join(', '),
            leftAt,
            ...(coveredShare === null ? {} : { coveredShare }),
            ...(more === null ? {} : { cost: more }),
          },
          href: what !== 'larger' && what !== 'several' ? `/trade/futures?symbol=${encodeURIComponent(symbol)}&stop=1` : '/trade/futures',
          severity: 'action',
          sourceSubject: venueWalkAwayBroken.subject,
          sourceIdempotencyKey: payload.noticeKey,
          outOfApp: true,
          askedChannels: ['push'],
          onlyAsked: true,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'venueOrderStays', venueOrderStays.subject, 'notify-venue-order-stays', async (payload) => {
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: 'trade.urgent.order_stays',
          titleKey: 'notify.trade.urgent.order_stays.title',
          bodyKey: `notify.trade.urgent.order_stays.body_${payload.side}${payload.orders > 1 ? '_more' : ''}`,
          params: {
            symbol: payload.symbol,
            coin: payload.symbol.replace(/^.*:/, '').replace(/-PERP$|[-/].*$/, ''),
            amount: payload.amount,
            price: payload.price,
            orders: payload.orders,
            noticeKey: payload.noticeKey,
          },
          href: `/trade/futures?symbol=${encodeURIComponent(payload.symbol)}`,
          severity: 'action',
          sourceSubject: venueOrderStays.subject,
          sourceIdempotencyKey: payload.noticeKey,
          outOfApp: true,
          askedChannels: ['push'],
          onlyAsked: true,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'venueUrgentNotice', venueUrgentNotice.subject, 'notify-venue-urgent-notice', async (payload) => {
      const titleKey = urgentNoticeTitleKey(payload);
      const bodyKey = urgentNoticeBodyKey(payload);
      nakIfRetryable(
        await notify.create({
          userId: payload.userId,
          kind: `trade.urgent.${payload.danger}`,
          titleKey,
          bodyKey,
          params: {
            symbol: payload.symbol,
            coin: payload.coin,
            side: payload.side,
            ...(payload.cost !== null ? { cost: payload.cost } : {}),
            ...(payload.distancePct !== null ? { distancePct: payload.distancePct } : {}),
            ...(payload.worse ? { worse: payload.worse } : {}),
            ...(payload.coveredShare !== null ? { coveredShare: payload.coveredShare } : {}),
          },
          href: `/trade/futures?symbol=${encodeURIComponent(payload.symbol)}&stop=1`,
          severity: 'action',
          sourceSubject: venueUrgentNotice.subject,
          sourceIdempotencyKey: payload.alertKey,
          outOfApp: true,
          askedChannels: ['push'],
          onlyAsked: true,
        }),
      );
    }),
  );

  pendingAttachments.push(
    attach(bus, 'supportTicketResolved', supportTicketResolved.subject, 'notify-support-ticket-resolved', async (payload) => {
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

  const feed = options.reconAlertFeed ?? new MemoryReconAlertFeedStore();
  const now = options.now ?? (() => new Date());
  pendingAttachments.push(
    attach(
      bus,
      'coreOpsReconciliationAlertOpened',
      coreOpsReconciliationAlertOpened.subject,
      'notify-recon-alert-opened',
      async (p, env) => {
        await feed.record(reconFeed.opened(p, env.idempotencyKey), now());
      },
    ),
  );
  pendingAttachments.push(
    attach(
      bus,
      'coreOpsReconciliationAlertUpdated',
      coreOpsReconciliationAlertUpdated.subject,
      'notify-recon-alert-updated',
      async (p, env) => {
        await feed.record(reconFeed.updated(p, env.idempotencyKey), now());
      },
    ),
  );
  pendingAttachments.push(
    attach(
      bus,
      'coreOpsReconciliationAlertResolved',
      coreOpsReconciliationAlertResolved.subject,
      'notify-recon-alert-resolved',
      async (p, env) => {
        await feed.record(reconFeed.resolved(p, env.idempotencyKey), now());
      },
    ),
  );
  pendingAttachments.push(
    attach(
      bus,
      'coreOpsReconciliationAlertAccepted',
      coreOpsReconciliationAlertAccepted.subject,
      'notify-recon-alert-accepted',
      async (p, env) => {
        await feed.record(reconFeed.accepted(p, env.idempotencyKey), now());
      },
    ),
  );

  const attachments = await Promise.all(pendingAttachments);

  if (attachments.length !== notifyEventConsumerCount()) {
    throw new Error(`notify event-wiring drift: attached ${attachments.length} consumers, matrix has ${notifyEventConsumerCount()}`);
  }

  return {
    subscriptions: attachments.map((a) => a.subscription).filter((s): s is Subscription => s !== null),
    pending: attachments.map((a) => a.pending).filter((p): p is PendingConsumer => p !== null),
  };
}
