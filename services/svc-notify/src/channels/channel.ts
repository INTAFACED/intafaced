import { CHANNEL_IDS, type ChannelId, OUT_OF_APP_CHANNELS } from '@intafaced/contracts/notify-call-schemas';

export type OutOfAppChannel = (typeof OUT_OF_APP_CHANNELS)[number];

export type RefusalCode =
  | 'vendor.email'
  | 'channel.not_configured'
  | 'channel.no_target'
  | 'channel.target_unverified'
  | 'channel.target_unroutable'
  | 'channel.disabled'
  | 'channel.muted'
  | 'channel.attempts_exhausted'
  | 'channel.transport_rejected'
  | 'channel.delivery_stuck'
  | 'channel.register_rate_limited'
  | 'channel.verify_rate_limited'
  | 'channel.address_not_ready'
  | 'channel.unprobed'
  | 'channel.recipient_quarantined';

export class ChannelRefusal extends Error {
  readonly code: RefusalCode;
  readonly channel: ChannelId;

  constructor(channel: ChannelId, code: RefusalCode, detail?: string) {
    super(detail ? `${channel}: ${code} (${detail})` : `${channel}: ${code}`);
    this.name = 'ChannelRefusal';
    this.channel = channel;
    this.code = code;
  }
}

export class ChannelDeliveryError extends Error {
  readonly channel: ChannelId;
  readonly retryable: boolean;
  readonly status: number | null;

  constructor(channel: ChannelId, message: string, opts: { retryable: boolean; status?: number }) {
    super(message);
    this.name = 'ChannelDeliveryError';
    this.channel = channel;
    this.retryable = opts.retryable;
    this.status = opts.status ?? null;
  }
}

export interface OutboundMessage {
  readonly notificationId: string;
  readonly userId: string;
  readonly channel: ChannelId;
  readonly kind: string;
  readonly severity: 'info' | 'action' | 'critical';
  readonly titleKey: string;
  readonly bodyKey: string;
  readonly title: string;
  readonly body: string;
  /** The same message without amounts, when it has any. A phone whose owner hides them shows this one. */
  readonly quiet?: { readonly title: string; readonly body: string };
  /** Messages with one name are one on a phone: the next replaces the last without a sound. An order that fills in parts rings once. */
  readonly tag?: string;
  /** When it happened. A phone that was off shows it once it's back, and then says since when it stands. */
  readonly at?: Date;
  /** A moment that the body names as `text`. A device puts its own local time there (`push-sw.js`). */
  readonly moment?: { readonly text: string; readonly at: number };
  readonly href: string | null;
  readonly locale: string;
  readonly address: string;
  readonly idempotencyKey: string;
}

export interface DeliveryReceipt {
  readonly reference: string | null;
}

/**
 * What a phone is told while the app is closed. `always`: a trade, a shop's money or their own protected money in danger, or a bill that didn't go out, which only the switch of the device itself silences. `choice`: what the person can switch off by itself (`preferences/categories.ts`). Anything else never leaves the app this way.
 * The beta's gateway keeps the same list (`tooling/beta/beta-push-gateway.mjs`), and its test compares the two.
 */
const PHONE_KINDS: Readonly<Record<string, 'always' | 'choice'>> = {
  'notify.channel.verify': 'always',
  'trade.urgent.forced_close': 'always',
  'trade.urgent.no_stop': 'always',
  'trade.urgent.part_stop': 'always',
  'trade.urgent.late_stop': 'always',
  'trade.urgent.unwatched': 'always',
  'trade.urgent.walk_away': 'always',
  'trade.urgent.loan': 'always',
  'trade.urgent.loan_sold': 'always',
  'trade.urgent.order_stays': 'always',
  'trade.exit_failed.stop_loss': 'always',
  'trade.exit_failed.take_profit': 'always',
  'trade.position.liquidated': 'always',
  'trade.risk.margin': 'always',
  'trade.risk.margin_call': 'always',
  'trade.risk.liquidation': 'always',
  'bank.bill.missed': 'always',
  // Only to its owner. It waits a day so that they can stop it.
  'bank.bill.new_payee': 'always',
  'bank.shop.other_number': 'always',
  // Only to the shop's owner, because nobody else can give it back while the guest stands there.
  'bank.shop.refund_asked': 'always',
  // Only to the card's owner. They have five minutes, and no answer is a no.
  'money.card_asks': 'always',
  // Their own limit for a day goes up, and for 24 hours they can still stop it.
  'money.guard.higher_limit': 'always',
  // Only to the seller. They have a day to stop another wallet, and nobody else can.
  'money.guard.paid_into_asked': 'always',
  'money.guard.paid_into_counts': 'always',
  'protocol.protected_account.own.payment_asked': 'always',
  'protocol.protected_account.own.leave_asked': 'always',
  'protocol.protected_account.own.change_asked': 'always',
  'protocol.protected_account.own.friend_agreed': 'always',
  'protocol.protected_account.own.daily_changed': 'always',
  'protocol.protected_account.own.allowance_given': 'always',
  'protocol.protected_account.own.all_stopped': 'always',
  'protocol.protected_account.own.owner_named': 'always',
  'protocol.protected_account.own.owner_overruled': 'always',
  'protocol.protected_account.own.claim_stopped': 'always',
  'protocol.protected_account.own.owner_changed': 'always',
  'protocol.protected_account.own.heir_waits': 'always',
  'protocol.protected_account.own.unfollowed': 'always',
  'protocol.protected_account.own.own_account': 'always',
  'trade.fill': 'choice',
  'trade.wait.ready': 'choice',
  'trade.wait.ended': 'choice',
  'alert.price.crossed': 'choice',
  'alert.funding.crossed': 'choice',
  'alert.watch.crossed': 'choice',
  'alert.scan.matched': 'choice',
};

export const isPushAllowedKind = (kind: string): boolean => Object.hasOwn(PHONE_KINDS, kind);
/** What whoever has the phone must not be able to silence: no mute holds it back on a way that stands. */
const NEVER_MUTED: ReadonlySet<string> = new Set(['money.guard.higher_limit', 'bank.bill.new_payee']);
export const isNeverMuted = (kind: string): boolean => NEVER_MUTED.has(kind);
/** A trade or a loan in danger at the exchange, which goes on there while we hold the account frozen. */
export const isDanger = (kind: string): boolean => kind.startsWith('trade.urgent.') || kind === 'trade.margin_use';
export const isPushAlwaysKind = (kind: string): boolean => isPushAllowedKind(kind) && PHONE_KINDS[kind] === 'always';

export interface NotificationChannel {
  readonly channel: ChannelId;
  readonly unavailableReason: RefusalCode | null;
  readonly probed?: boolean;
  probe?(): Promise<boolean>;
  deliver(message: OutboundMessage): Promise<DeliveryReceipt>;
}
export { CHANNEL_IDS, type ChannelId, OUT_OF_APP_CHANNELS };
