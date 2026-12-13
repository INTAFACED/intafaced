import type { Amount } from '@intafaced/ledger-client';
import { PayError } from '../payment-service.js';
import { MAX_ATTEMPTS_PER_CYCLE, type StallReason } from './charge-cycle.js';
import { CARD_MANDATE_CHARGE_SOCKET, PRECHARGE_NOTIFY_SOCKET } from '@intafaced/contracts/pay-subscription-procedures';

export const SUBSCRIPTION_PATHS = ['crypto_invoice', 'card'] as const;
export type SubscriptionPath = (typeof SUBSCRIPTION_PATHS)[number];

export function normaliseSubscriptionPath(path: string | undefined): SubscriptionPath {
  const raw = (path ?? 'crypto_invoice').trim();
  if (raw === 'crypto_invoice') return 'crypto_invoice';
  if (raw === 'card' || raw === 'card_mandate') return 'card';
  throw new PayError(`Subscription path ${JSON.stringify(raw)} is not supported — use crypto_invoice or card`, 'pay.subscription_invalid', {
    path: raw,
  });
}

export const PRECHARGE_NOTIFY_UNPUBLISHED = 'pay.precharge_notify_unpublished' as const;

export const SUBSCRIPTION_NOTIFY_UNWIRED = 'pay.subscription_notify_unwired' as const;

export const SUBSCRIPTION_NOTIFY_FAILED = 'pay.subscription_notify_failed' as const;

export type PreChargeNotifyStatus = 'attempted' | 'skipped_unwired' | 'failed';

export type PreChargeNotifyDelivery = { readonly inAppDeliveryRowExists: true };

export type SubscriptionPreChargeNotify = (event: {
  readonly type: 'subscription.invoice_upcoming';
  readonly subscriptionId: string;
  readonly occurrence: number;
  readonly merchantId: string;
  readonly customerId: string;
  readonly amount: string;
  readonly assetId: string;
  readonly idempotencyKey: string;
}) => void | boolean | PreChargeNotifyDelivery | Promise<void | boolean | PreChargeNotifyDelivery>;

export const DUNNING_STALL_REASON: StallReason = 'arrears';

export type MandateChargeDisposition =
  { kind: 'open_crypto_invoice' } | { kind: 'refuse'; code: 'pay.mandate_rail_absent'; socket: typeof CARD_MANDATE_CHARGE_SOCKET };

export interface MandatePathRow {
  path: SubscriptionPath;
  charge: MandateChargeDisposition['kind'];
  posture: string;
  opensMoney: boolean;
}

export const MANDATE_PATH_MATRIX: readonly MandatePathRow[] = [
  {
    path: 'crypto_invoice',
    charge: 'open_crypto_invoice',
    opensMoney: true,
    posture: 'invoice-and-watch — opens a payment; customer pays; capture settles the period',
  },
  {
    path: 'card',
    charge: 'refuse',
    opensMoney: false,
    posture: `absent charge-against-mandate — refuse pay.mandate_rail_absent until ${CARD_MANDATE_CHARGE_SOCKET}`,
  },
] as const;

export type PreChargeNotifyGap = {
  status: 'unwired';
  notifyStatus: 'skipped_unwired';
  code: typeof SUBSCRIPTION_NOTIFY_UNWIRED;
  socket: typeof PRECHARGE_NOTIFY_SOCKET;
  inventForbidden: true;
  notified: false;
  merchantReadable: string;
};

export type PreChargeNotifyRecord = {
  notifyStatus: PreChargeNotifyStatus;
  code: typeof SUBSCRIPTION_NOTIFY_UNWIRED | typeof SUBSCRIPTION_NOTIFY_FAILED | null;
  notified: boolean;
  inAppDeliveryRowExists: boolean;
  socket: typeof PRECHARGE_NOTIFY_SOCKET;
  subscriptionId: string;
  occurrence: number;
  path: SubscriptionPath;
};

export function preChargeNotifyGap(): PreChargeNotifyGap {
  return {
    status: 'unwired',
    notifyStatus: 'skipped_unwired',
    code: SUBSCRIPTION_NOTIFY_UNWIRED,
    socket: PRECHARGE_NOTIFY_SOCKET,
    inventForbidden: true,
    notified: false,
    merchantReadable:
      'Pre-charge notify is recorded as skipped_unwired unless a NotifyPort is injected. Post-payment webhooks may fire after money-path work. Customer inbox still needs socket.pay-precharge-notify. notified is never true from an attempt alone.',
  };
}

export function assertPrechargeNotifyUnpublished(gap: {
  notified: boolean;
  inAppDeliveryRowExists?: boolean;
  status?: string;
  code?: string | null;
  notifyStatus?: string;
}): void {
  if ((gap.notified && gap.inAppDeliveryRowExists !== true) || gap.status === 'published' || gap.status === 'delivered') {
    throw new PayError('Pre-charge notify is unpublished — refusing to pretend the payer was notified', PRECHARGE_NOTIFY_UNPUBLISHED);
  }
}

export function acknowledgePreChargeNotifyBeforeCharge(input: {
  subscriptionId: string;
  occurrence: number;
  path: string;
}): PreChargeNotifyGap & { subscriptionId: string; occurrence: number; path: SubscriptionPath } {
  const path = normaliseSubscriptionPath(input.path);
  const gap = preChargeNotifyGap();
  return {
    ...gap,
    subscriptionId: input.subscriptionId,
    occurrence: input.occurrence,
    path,
  };
}

export async function recordPreChargeNotifyAttempt(input: {
  notify?: SubscriptionPreChargeNotify;
  subscriptionId: string;
  occurrence: number;
  path: string;
  merchantId: string;
  customerId: string;
  amount: string;
  assetId: string;
  idempotencyKey: string;
}): Promise<PreChargeNotifyRecord> {
  const path = normaliseSubscriptionPath(input.path);
  const base = {
    notified: false as const,
    inAppDeliveryRowExists: false as const,
    socket: PRECHARGE_NOTIFY_SOCKET,
    subscriptionId: input.subscriptionId,
    occurrence: input.occurrence,
    path,
  };
  if (!input.notify) {
    return { ...base, notifyStatus: 'skipped_unwired', code: SUBSCRIPTION_NOTIFY_UNWIRED };
  }
  try {
    const delivery = await Promise.resolve(
      input.notify({
        type: 'subscription.invoice_upcoming',
        subscriptionId: input.subscriptionId,
        occurrence: input.occurrence,
        merchantId: input.merchantId,
        customerId: input.customerId,
        amount: input.amount,
        assetId: input.assetId,
        idempotencyKey: input.idempotencyKey,
      }),
    );
    const inAppDeliveryRowExists = typeof delivery === 'object' && delivery !== null && delivery.inAppDeliveryRowExists === true;
    return { ...base, notified: inAppDeliveryRowExists, inAppDeliveryRowExists, notifyStatus: 'attempted', code: null };
  } catch {
    return { ...base, notifyStatus: 'failed', code: SUBSCRIPTION_NOTIFY_FAILED };
  }
}

export function mandateChargeDisposition(path: string): MandateChargeDisposition {
  const normalised = normaliseSubscriptionPath(path);
  if (normalised === 'crypto_invoice') return { kind: 'open_crypto_invoice' };
  return {
    kind: 'refuse',
    code: 'pay.mandate_rail_absent',
    socket: CARD_MANDATE_CHARGE_SOCKET,
  };
}

export function assertChargeTracesToMandate(input: {
  executionSubscriptionId: string;
  subscriptionId: string;
  mandateId: string | null | undefined;
  mandateStatus: 'active' | 'cancelled' | 'expired' | null | undefined;
  amount: Amount;
  mandateAmount: Amount | null | undefined;
}): void {
  if (!input.mandateId) {
    throw new PayError('Charge has no mandate — refused', 'pay.mandate_not_found');
  }
  if (input.executionSubscriptionId !== input.subscriptionId) {
    throw new PayError('Execution is not keyed to its subscription', 'pay.subscription_invalid');
  }
  if (input.mandateStatus !== 'active') {
    throw new PayError(`Mandate ${input.mandateId} is ${input.mandateStatus ?? 'missing'}`, 'pay.mandate_inactive');
  }
  if (input.mandateAmount === null || input.mandateAmount === undefined) {
    throw new PayError('Mandate amount missing — refuse charge', 'pay.subscription_invalid');
  }
  if (input.amount !== input.mandateAmount) {
    throw new PayError('Charge amount does not match mandate amount', 'pay.subscription_exceeds_mandate');
  }
}

export function mandateDunningBound(): {
  maxAttemptsPerCycle: number;
  afterLimit: 'stall_named';
  stallReason: 'arrears';
} {
  return {
    maxAttemptsPerCycle: MAX_ATTEMPTS_PER_CYCLE,
    afterLimit: 'stall_named',
    stallReason: 'arrears',
  };
}

export function dunningAttemptsExhausted(attemptCount: number): boolean {
  return attemptCount >= MAX_ATTEMPTS_PER_CYCLE;
}

export function pathOpensMoney(path: string): boolean {
  return mandateChargeDisposition(path).kind === 'open_crypto_invoice';
}

export function assertCardMandateCannotOpenMoney(path: string): void {
  const normalised = normaliseSubscriptionPath(path);
  if (normalised !== 'card') return;
  if (pathOpensMoney(path)) {
    throw new PayError(
      `Card mandate path ${JSON.stringify(path)} opened money — acquiring is ${CARD_MANDATE_CHARGE_SOCKET}`,
      'pay.mandate_rail_absent',
      { path, socket: CARD_MANDATE_CHARGE_SOCKET },
    );
  }
  const d = mandateChargeDisposition(path);
  if (d.kind !== 'refuse' || d.code !== 'pay.mandate_rail_absent') {
    throw new PayError(`Card mandate rail must refuse pay.mandate_rail_absent (${CARD_MANDATE_CHARGE_SOCKET})`, 'pay.mandate_rail_absent', {
      path,
      socket: CARD_MANDATE_CHARGE_SOCKET,
    });
  }
}

export function subscriptionsProductPosture(): {
  mountain: 'pay.subscriptions';
  boardDoneBar: 'Mandates product-complete; notify gaps honest';
  paths: readonly MandatePathRow[];
  crypto: { status: 'product_complete'; charge: 'open_crypto_invoice'; model: 'invoice-and-watch' };
  card: {
    status: 'refuse_closed';
    code: 'pay.mandate_rail_absent';
    socket: typeof CARD_MANDATE_CHARGE_SOCKET;
  };
  dunning: ReturnType<typeof mandateDunningBound>;
  preChargeNotify: PreChargeNotifyGap;
  cancel: { immediacy: 'immediate'; retentionDelayForbidden: true };
  reconsent: { priceOrCeilingChange: 'refuse'; code: 'pay.subscription_reconsent_required' };
} {
  return {
    mountain: 'pay.subscriptions',
    boardDoneBar: 'Mandates product-complete; notify gaps honest',
    paths: MANDATE_PATH_MATRIX,
    crypto: { status: 'product_complete', charge: 'open_crypto_invoice', model: 'invoice-and-watch' },
    card: {
      status: 'refuse_closed',
      code: 'pay.mandate_rail_absent',
      socket: CARD_MANDATE_CHARGE_SOCKET,
    },
    dunning: mandateDunningBound(),
    preChargeNotify: preChargeNotifyGap(),
    cancel: { immediacy: 'immediate', retentionDelayForbidden: true },
    reconsent: { priceOrCeilingChange: 'refuse', code: 'pay.subscription_reconsent_required' },
  };
}
export { CARD_MANDATE_CHARGE_SOCKET, PRECHARGE_NOTIFY_SOCKET };
