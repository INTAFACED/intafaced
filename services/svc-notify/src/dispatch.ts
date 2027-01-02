import { createHash } from 'node:crypto';
import type { ChannelRegistry } from './channels/registry.js';
import {
  ChannelDeliveryError,
  ChannelRefusal,
  isDanger,
  isNeverMuted,
  isPushAllowedKind,
  OUT_OF_APP_CHANNELS,
  type ChannelId,
  type OutboundMessage,
  type OutOfAppChannel,
  type RefusalCode,
} from './channels/channel.js';
import { outside } from './channels/outside.js';
import { normaliseLocale, renderNotification, renderQuiet } from './channels/render.js';
import { deviceOf, type ChannelTarget, type DeliveryRecord, type DeliveryStore, type TargetStore } from './channel-store.js';
import { devicesThatHear, type LiveSignIns } from './device-hearing.js';
import { hearsSince, type TakenBackRead } from '@intafaced/contracts/identity-live-sign-ins-client';
import type { Notification } from './store.js';
import { withNotifySpan } from './tracing.js';
import { EMPTY_MUTE_PREFS, isChannelMuted, type ChannelMutePrefs, type MuteableChannel, type NotifySeverity } from './preferences/mute.js';

const LIST_WAITS_MS = 1_000;

const MAILED_KINDS: ReadonlySet<string> = new Set(['support.rate_request']);

export interface DispatchOptions {
  readonly maxAttempts: number;
  readonly outOfAppEnabled: boolean;
  readonly liveSignIns: LiveSignIns;
  /** An address or number confirmed before the person took their account back is somebody's who may not be them. */
  readonly takenBackAt: TakenBackRead;
  readonly disabledChannels?: () => Promise<ReadonlySet<ChannelId>>;
  readonly mutePrefsOf?: (userId: string) => Promise<ChannelMutePrefs> | ChannelMutePrefs;
  readonly planOutOfApp?: (input: {
    userId: string;
    kind: string;
    channel: MuteableChannel;
    severity: NotifySeverity;
  }) => Promise<'send' | 'muted'>;
  readonly recipientHealth?: RecipientHealthPort;
}

export interface RecipientHealthPort {
  readonly quarantineOf: (userId: string, channel: OutOfAppChannel, address: string) => Promise<{ reason: string } | null>;
  readonly record: (input: {
    userId: string;
    channel: OutOfAppChannel;
    address: string;
    ok: boolean;
    code: string | null;
  }) => Promise<void>;
}

export interface ChannelOutcome {
  readonly channel: ChannelId;
  readonly status: 'accepted' | 'refused' | 'failed' | 'abandoned' | 'already_accepted' | 'waiting';
  readonly code: RefusalCode | null;
  readonly detail: string | null;
  readonly retryable: boolean;
  /** Nothing was sent and no delivery row says so, because nobody could say who hears. Whoever tries again by the rows has to look here too. */
  readonly untold?: true;
}

export interface DispatchReport {
  readonly notificationId: string;
  readonly outcomes: readonly ChannelOutcome[];
  readonly retry: boolean;
}

const receiptsByStore = new WeakMap<DeliveryStore, Map<string, { reference: string | null; attempt: number }>>();

function receiptInHand(store: DeliveryStore): Map<string, { reference: string | null; attempt: number }> {
  let held = receiptsByStore.get(store);
  if (held == null) {
    held = new Map();
    receiptsByStore.set(store, held);
  }
  return held;
}

export class NotificationDispatcher {
  constructor(
    private readonly channels: ChannelRegistry,
    private readonly targets: TargetStore,
    private readonly deliveries: DeliveryStore,
    private readonly options: DispatchOptions,
  ) {}

  async dispatch(
    notification: Notification,
    opts: { outOfApp?: boolean; asked?: readonly OutOfAppChannel[]; only?: boolean } = {},
  ): Promise<DispatchReport> {
    return withNotifySpan(
      'notify.dispatch',
      { op: 'dispatch', kind: notification.kind, sourceSubject: notification.sourceSubject },
      async (span) => {
        const outOfApp = opts.outOfApp !== false;
        const asked = new Set<ChannelId>(opts.asked ?? []);
        const verified = await this.targets.verified(notification.userId);
        let devices: readonly ChannelTarget[] = verified.filter((t) => t.channel === 'push');
        const outcomes: ChannelOutcome[] = [];
        const neverMuted = isNeverMuted(notification.kind);
        const ownerDisabled = outOfApp && this.options.disabledChannels ? await this.options.disabledChannels() : new Set<ChannelId>();

        const unverified =
          notification.severity === 'critical' || (outOfApp && asked.size > 0)
            ? new Set(await this.targets.unverifiedChannels(notification.userId))
            : new Set<ChannelId>();

        outcomes.push(await this.attempt(notification, 'inapp', notification.id, normaliseLocale(null)));

        if (!outOfApp) {
          const retry = outcomes.some((o) => o.retryable);
          span.setAttribute('intafaced.notify.channels_attempted', outcomes.length);
          span.setAttribute('intafaced.notify.channels_accepted', outcomes.filter((o) => o.status === 'accepted').length);
          span.setAttribute('intafaced.notify.dispatch_retry', retry);
          span.setAttribute('intafaced.notify.out_of_app', false);
          return { notificationId: notification.id, outcomes, retry };
        }

        for (const channel of OUT_OF_APP_CHANNELS) {
          if (opts.only && !asked.has(channel)) continue;
          let target = verified.find((t) => t.channel === channel);

          if (!this.options.outOfAppEnabled || ownerDisabled.has(channel)) {
            if (target || notification.severity === 'critical' || asked.has(channel)) {
              outcomes.push(
                await this.refuse(
                  notification,
                  channel,
                  'channel.disabled',
                  target
                    ? null
                    : unverified.has(channel)
                      ? 'address registered but never confirmed'
                      : 'no confirmed address on this channel',
                ),
              );
            }
            continue;
          }

          if (channel === 'push' && !isPushAllowedKind(notification.kind)) {
            if (target || asked.has(channel)) {
              outcomes.push(await this.refuse(notification, channel, 'channel.disabled', `a phone is not told of ${notification.kind}`));
            }
            continue;
          }

          let unsure = false;
          if (channel === 'push' && target) {
            const hear = await this.hearing(notification.userId, devices);
            if (hear === 'unknown') unsure = true;
            else {
              devices = hear;
              target = hear[0];
            }
          }
          if (channel !== 'push' && target) {
            const stands = await this.stillTheirs(target, isDanger(notification.kind));
            if (stands === 'unknown') unsure = true;
            else if (!stands) {
              target = undefined;
              unverified.add(channel);
            }
          }

          const noSender = this.channels.get(channel).unavailableReason === 'channel.not_configured';
          const owed = channel === 'email' && MAILED_KINDS.has(notification.kind) && noSender;

          if (!target) {
            if (owed) {
              const unconfirmed = (await this.targets.unverifiedChannels(notification.userId)).includes(channel);
              outcomes.push(
                await this.waitUnsent(
                  notification,
                  channel,
                  unconfirmed ? 'address registered but never confirmed' : 'no confirmed address on this channel',
                ),
              );
              continue;
            }
            if (asked.has(channel) && noSender) {
              outcomes.push(
                await this.refuse(
                  notification,
                  channel,
                  'channel.not_configured',
                  unverified.has(channel) ? 'address registered but never confirmed' : 'no confirmed address on this channel',
                ),
              );
              continue;
            }
            if (notification.severity === 'critical' || asked.has(channel)) {
              const code = unverified.has(channel) ? 'channel.target_unverified' : 'channel.no_target';
              outcomes.push(await this.refuse(notification, channel, code));
            }
            continue;
          }

          if (this.options.recipientHealth && notification.severity !== 'critical' && !neverMuted) {
            let held: { reason: string } | null = null;
            for (const one of channel === 'push' ? devices : [target]) {
              target = one;
              held = await this.options.recipientHealth.quarantineOf(notification.userId, channel, one.address).catch(() => null);
              if (!held) break;
            }
            if (held) {
              outcomes.push(await this.refuse(notification, channel, 'channel.recipient_quarantined', held.reason));
              continue;
            }
          }

          if (this.options.mutePrefsOf && !neverMuted) {
            const prefs = await this.options.mutePrefsOf(notification.userId);
            if (isChannelMuted(prefs ?? EMPTY_MUTE_PREFS, channel as MuteableChannel, notification.severity)) {
              outcomes.push(await this.refuse(notification, channel, 'channel.muted'));
              continue;
            }
          }

          if (this.options.planOutOfApp && notification.severity !== 'critical' && !neverMuted) {
            const plan = await this.options.planOutOfApp({
              userId: notification.userId,
              kind: notification.kind,
              channel: channel as MuteableChannel,
              severity: notification.severity,
            });
            if (plan === 'muted') {
              outcomes.push(await this.refuse(notification, channel, 'channel.muted'));
              continue;
            }
          }

          if (owed) {
            outcomes.push(await this.waitUnsent(notification, channel, null));
            continue;
          }

          if (unsure) {
            outcomes.push({
              channel,
              status: 'failed',
              code: null,
              detail: 'nobody could say whether it is still theirs',
              retryable: true,
              untold: true,
            });
            continue;
          }

          const first = await this.attempt(notification, channel, target.address, target.locale);
          const more = channel === 'push' && first.status !== 'refused' ? await this.othersThan(target, first, devices) : [];
          const again = await Promise.all(more.map((one) => this.tellToo(notification, one)));
          outcomes.push(again.includes(true) ? { ...first, retryable: true } : first);
        }

        const retry = outcomes.some((o) => o.retryable);
        span.setAttribute('intafaced.notify.channels_attempted', outcomes.length);
        span.setAttribute('intafaced.notify.channels_accepted', outcomes.filter((o) => o.status === 'accepted').length);
        span.setAttribute('intafaced.notify.dispatch_retry', retry);

        return { notificationId: notification.id, outcomes, retry };
      },
    );
  }

  private async waitUnsent(notification: Notification, channel: ChannelId, detail: string | null): Promise<ChannelOutcome> {
    if (detail !== null && this.options.mutePrefsOf && notification.severity !== 'critical') {
      const prefs = await this.options.mutePrefsOf(notification.userId);
      if (isChannelMuted(prefs ?? EMPTY_MUTE_PREFS, channel as MuteableChannel, notification.severity)) {
        return this.refuse(notification, channel, 'channel.muted');
      }
    }
    const row = await this.deliveries.wait(notification.id, channel, 'vendor.email', detail);
    if (row.status === 'pending' && row.attempts === 0) {
      return { channel, status: 'waiting', code: row.refusalCode, detail: row.detail, retryable: false };
    }
    if (row.status === 'accepted') return fromExistingClaim(channel, 'already_accepted', row);
    if (row.status === 'pending') return fromExistingClaim(channel, 'in_flight', row);
    return fromExistingClaim(channel, 'terminal', row);
  }

  private async refuse(
    notification: Notification,
    channel: ChannelId,
    code: RefusalCode,
    detail: string | null = null,
  ): Promise<ChannelOutcome> {
    const recovered = await this.reconcileInHand(notification.id, channel);
    if (recovered) return recovered;
    const claim = await this.deliveries.claim(notification.id, channel, this.options.maxAttempts);
    if (!claim.claimed) {
      if (claim.reason === 'receipt_pending') {
        const recovered = await this.reconcileInHand(notification.id, channel);
        if (recovered) return recovered;
        return this.settleAccepted(notification.id, channel, claim.record.id, claim.record.attempts, claim.record.reference);
      }
      return fromExistingClaim(channel, claim.reason, claim.record);
    }

    await this.deliveries.settle({
      id: claim.id,
      attempt: claim.attempt,
      status: 'refused',
      refusalCode: code,
      detail,
      attempted: false,
    });
    return { channel, status: 'refused', code, detail, retryable: false };
  }

  private async noteHealth(
    notification: Notification,
    channel: ChannelId,
    address: string,
    ok: boolean,
    code: string | null,
  ): Promise<void> {
    const health = this.options.recipientHealth;
    if (!health || channel === 'inapp') return;
    try {
      await health.record({ userId: notification.userId, channel, address, ok, code });
    } catch {}
  }

  private async attempt(notification: Notification, channel: ChannelId, address: string, locale: string): Promise<ChannelOutcome> {
    const handKey = receiptKey(notification.id, channel);
    const recovered = await this.reconcileInHand(notification.id, channel);
    if (recovered) return recovered;
    const claim = await this.deliveries.claim(notification.id, channel, this.options.maxAttempts);
    if (!claim.claimed) {
      if (claim.reason === 'receipt_pending') {
        const recovered = await this.reconcileInHand(notification.id, channel);
        if (recovered) return recovered;
        return this.settleAccepted(notification.id, channel, claim.record.id, claim.record.attempts, claim.record.reference);
      }
      return fromExistingClaim(channel, claim.reason, claim.record);
    }

    const held = receiptInHand(this.deliveries).get(handKey);
    if (held) {
      const recovered = await this.reconcileInHand(notification.id, channel);
      if (recovered) return recovered;
    }

    let receipt: { reference: string | null };
    try {
      receipt = await this.channels.get(channel).deliver(outbound(notification, { channel, address, locale }));
    } catch (err) {
      if (err instanceof ChannelRefusal) {
        await this.deliveries.settle({
          id: claim.id,
          attempt: claim.attempt,
          status: 'refused',
          refusalCode: err.code,
          detail: err.message,
          attempted: false,
        });
        return { channel, status: 'refused', code: err.code, detail: err.message, retryable: false };
      }

      const retryable = err instanceof ChannelDeliveryError ? err.retryable : true;
      const detail = err instanceof Error ? err.message : String(err);
      const exhausted = claim.attempt >= this.options.maxAttempts;
      const status = retryable && !exhausted ? 'failed' : 'abandoned';
      const refusalCode = exhausted ? 'channel.attempts_exhausted' : status === 'abandoned' ? 'channel.transport_rejected' : null;

      await this.deliveries.settle({
        id: claim.id,
        attempt: claim.attempt,
        status,
        refusalCode,
        detail,
        attempted: true,
      });
      await this.dropGone(notification.userId, { channel, address }, err);
      if (status === 'abandoned') await this.noteHealth(notification, channel, address, false, refusalCode);
      return { channel, status, code: refusalCode, detail, retryable: status === 'failed' };
    }

    receiptInHand(this.deliveries).set(handKey, { reference: receipt.reference, attempt: claim.attempt });
    const finished = await this.finishReceipt(handKey, notification.id, channel, claim.id, claim.attempt, receipt.reference);
    if (finished.status === 'accepted') await this.noteHealth(notification, channel, address, true, null);
    return finished;
  }

  /** An end without an answer can be of an earlier round and about a device that is gone since. Then every one that is left is asked, under its own key. */
  private async othersThan(
    target: ChannelTarget,
    first: ChannelOutcome,
    devices: readonly ChannelTarget[],
  ): Promise<readonly ChannelTarget[]> {
    if (first.status !== 'abandoned') return devices.filter((one) => one !== target);
    const left = (await this.targets.verified(target.userId)).filter((one) => one.channel === 'push');
    const hear = await this.hearing(target.userId, left);
    return hear === 'unknown' ? [] : hear;
  }

  private async stillTheirs(target: ChannelTarget, danger: boolean): Promise<boolean | 'unknown'> {
    const back = await this.options.takenBackAt(target.userId).catch(() => 'unknown' as const);
    if (back === 'unknown') return back;
    const hears = hearsSince(back, target.verifiedAt);
    if (hears !== 'nothing') return hears === 'all' || danger;
    const at = back !== null && 'frozen' in back ? back.at : back;
    // Whether its row says so now or next time: it isn't told.
    if (at) await this.targets.doubt(target.userId, at).catch(() => undefined);
    return false;
  }

  private hearing(userId: string, devices: readonly ChannelTarget[]): Promise<readonly ChannelTarget[] | 'unknown'> {
    return devicesThatHear(this.targets, this.options.liveSignIns, userId, devices);
  }

  /** Ends the devices whose sign-in has ended, and doubts an address of before the account was taken back: a list names only who hears. */
  async endSilentDevices(userId: string): Promise<void> {
    const verified = await this.targets.verified(userId);
    const devices = verified.filter((one) => one.channel === 'push');
    const rest = verified.filter((one) => one.channel !== 'push');
    let late: ReturnType<typeof setTimeout> | undefined;
    // The list is part of the app's start, so a slow answer doesn't hold it up. Nobody is told anything by it.
    const asked = Promise.all([this.hearing(userId, devices), ...rest.map((one) => this.stillTheirs(one, true))]);
    await Promise.race([asked, new Promise((resolve) => (late = setTimeout(resolve, LIST_WAITS_MS)))]);
    clearTimeout(late);
  }

  /** One more device of theirs. The gateway sends nothing twice under one key, so another round reaches only whoever heard nothing. True: ask it again. */
  private async tellToo(notification: Notification, { channel, address, locale }: ChannelTarget): Promise<boolean> {
    try {
      await this.channels.get(channel).deliver(outbound(notification, { channel, address, locale }));
      return false;
    } catch (err) {
      await this.dropGone(notification.userId, { channel, address }, err);
      return err instanceof ChannelDeliveryError && err.retryable;
    }
  }

  /** A browser that gave its address up (404, 410 Gone). Only this address goes, and only while the person still holds it. */
  private async dropGone(userId: string, { channel, address }: Pick<ChannelTarget, 'channel' | 'address'>, err: unknown): Promise<void> {
    if (channel !== 'push' || !(err instanceof ChannelDeliveryError) || (err.status !== 404 && err.status !== 410)) return;
    await this.targets.removeIfAddress(userId, 'push', address).catch(() => undefined);
  }

  private async reconcileInHand(notificationId: string, channel: ChannelId): Promise<ChannelOutcome | null> {
    const handKey = receiptKey(notificationId, channel);
    const held = receiptInHand(this.deliveries).get(handKey);
    if (!held) return null;
    const row = (await this.deliveries.listForNotification(notificationId)).find((record) => record.channel === channel);
    if (row?.status === 'accepted' && row.reference === held.reference && (held.reference !== null || row.attempts === held.attempt)) {
      receiptInHand(this.deliveries).delete(handKey);
      return { channel, status: 'already_accepted', code: null, detail: null, retryable: false };
    }
    if (row?.status === 'pending' && row.attempts === held.attempt) {
      return this.finishReceipt(handKey, notificationId, channel, row.id, row.attempts, held.reference);
    }
    return { channel, status: 'failed', code: null, detail: 'gateway receipt is not recorded on a pending delivery', retryable: true };
  }

  private async finishReceipt(
    handKey: string,
    notificationId: string,
    channel: ChannelId,
    id: string,
    attempt: number,
    reference: string | null,
  ): Promise<ChannelOutcome> {
    const noted = { id, attempt, reference };
    let noteDetail: string | null = null;
    for (let pass = 0; pass < 3; pass++) {
      try {
        await this.deliveries.noteReceipt(noted);
        if (noteDetail != null && (await this.receiptLanded(notificationId, channel, attempt, reference))) {
          receiptInHand(this.deliveries).delete(handKey);
          return { channel, status: 'failed', code: null, detail: noteDetail, retryable: true };
        }
        break;
      } catch (err) {
        noteDetail = err instanceof Error ? err.message : String(err);
        if (await this.pendingReceiptStored(notificationId, channel, attempt, reference)) {
          receiptInHand(this.deliveries).delete(handKey);
          return { channel, status: 'failed', code: null, detail: noteDetail, retryable: true };
        }
      }
    }

    const settled = await this.settleAccepted(notificationId, channel, id, attempt, reference);
    const landed = await this.receiptLanded(notificationId, channel, attempt, reference);
    if (landed) receiptInHand(this.deliveries).delete(handKey);
    if (settled.status === 'accepted' && !landed) {
      return { channel, status: 'failed', code: null, detail: 'gateway receipt acceptance is not recorded', retryable: true };
    }
    return settled;
  }

  private async receiptLanded(notificationId: string, channel: ChannelId, attempt: number, reference: string | null): Promise<boolean> {
    const row = (await this.deliveries.listForNotification(notificationId)).find((r) => r.channel === channel);
    if (row == null || row.attempts !== attempt || row.reference !== reference) return false;
    if (row.status === 'accepted') return true;
    return row.status === 'pending' && row.attemptedAt != null;
  }

  private async pendingReceiptStored(
    notificationId: string,
    channel: ChannelId,
    attempt: number,
    reference: string | null,
  ): Promise<boolean> {
    const row = (await this.deliveries.listForNotification(notificationId)).find((r) => r.channel === channel);
    return row != null && row.status === 'pending' && row.attempts === attempt && row.attemptedAt != null && row.reference === reference;
  }

  private async settleAccepted(
    notificationId: string,
    channel: ChannelId,
    id: string,
    attempt: number,
    reference: string | null,
  ): Promise<ChannelOutcome> {
    try {
      await this.deliveries.settle({
        id,
        attempt,
        status: 'accepted',
        reference,
        attempted: true,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      return { channel, status: 'failed', code: null, detail, retryable: true };
    }
    const row = (await this.deliveries.listForNotification(notificationId)).find((record) => record.id === id);
    if (row?.status !== 'accepted' || row.attempts !== attempt || row.reference !== reference) {
      return { channel, status: 'failed', code: null, detail: 'gateway receipt acceptance is not recorded', retryable: true };
    }
    return { channel, status: 'accepted', code: null, detail: null, retryable: false };
  }
}

/** One message as it goes out. Each device has a key of its own, so what one of them heard keeps no other from hearing it. */
function outbound(
  notification: Notification,
  { channel, address, locale }: Pick<ChannelTarget, 'channel' | 'address' | 'locale'>,
): OutboundMessage {
  const told = outside(notification);
  const { title, body } = renderNotification(told, locale, channel);
  const push = channel === 'push';
  const quiet = push ? renderQuiet(told, locale) : null;
  const device = push ? `:${createHash('sha256').update(deviceOf(address)).digest('hex').slice(0, 16)}` : '';
  return {
    notificationId: notification.id,
    userId: notification.userId,
    channel,
    kind: notification.kind,
    severity: notification.severity,
    titleKey: notification.titleKey,
    bodyKey: notification.bodyKey,
    title,
    body,
    ...(quiet ? { quiet } : {}),
    ...(push ? { ...tagOf(notification), ...momentOf(notification), at: notification.createdAt } : {}),
    href: notification.href,
    locale: normaliseLocale(locale),
    address,
    idempotencyKey: `${notification.id}:${channel}${device}`,
  };
}

function momentOf({ params: { from, fromAt } }: Notification): Pick<OutboundMessage, 'moment'> {
  const at = typeof fromAt === 'string' ? Date.parse(fromAt) : NaN;
  return typeof from === 'string' && from && !Number.isNaN(at) ? { moment: { text: from, at } } : {};
}

/** The order's own name holds the wallet's address, so a phone gets only its fingerprint. */
export function tagOf({ kind, params }: Notification): { tag?: string } {
  // The device adds the market (`push-sw.js`), and a page of the app names its own notice the same way (`urgent-notice.ts`).
  // One that got nearer has a name of its own, else it would take the place of the first without a sound.
  const worse = typeof params['worse'] === 'number' ? `:${params['worse']}` : '';
  // And so has each time we couldn't look: the next one rings again.
  if (kind === 'trade.urgent.unwatched') return { tag: `unwatched:${Math.floor(Date.parse(String(params['since'])) / 60_000) || 0}` };
  if (kind === 'trade.urgent.walk_away') return { tag: `away:${Math.floor(Date.parse(String(params['leftAt'])) / 60_000) || 0}` };
  // The page names its own notice of it the same way (`planUrgentNotice`), so the first step never rings twice.
  if (kind === 'trade.urgent.loan') return { tag: `one-line:loan:near${worse}` };
  // Sales within a minute are one fall: the newest says what is owed now.
  if (kind === 'trade.urgent.loan_sold') return { tag: `loan-sold:${Math.floor(Date.parse(String(params['soldAt'])) / 60_000) || 0}` };
  // An order that stays is no missing stop, and never takes the place of one.
  if (kind === 'trade.urgent.order_stays')
    return { tag: `stays:${createHash('sha256').update(String(params['noticeKey'])).digest('hex').slice(0, 16)}` };
  if (kind.startsWith('trade.urgent.')) return { tag: kind === 'trade.urgent.forced_close' ? `forced${worse}` : 'unprotected' };
  const order = kind === 'trade.fill' ? params['order'] : null;
  // The end of an order over time is news of its own, so it doesn't take the place of its first piece without a sound.
  const name = typeof order === 'string' && params['done'] === true ? `${order}:done` : order;
  return typeof name === 'string' ? { tag: `order:${createHash('sha256').update(name).digest('hex').slice(0, 16)}` } : {};
}

function receiptKey(notificationId: string, channel: ChannelId): string {
  return `${notificationId}\0${channel}`;
}

function fromExistingClaim(
  channel: ChannelId,
  reason: 'already_accepted' | 'terminal' | 'exhausted' | 'in_flight',
  record: DeliveryRecord,
): ChannelOutcome {
  if (reason === 'already_accepted') {
    return { channel, status: 'already_accepted', code: null, detail: null, retryable: false };
  }
  if (reason === 'in_flight') {
    return {
      channel,
      status: 'failed',
      code: null,
      detail: 'delivery claim held by another worker',
      retryable: true,
    };
  }
  return {
    channel,
    status: record.status === 'pending' ? 'failed' : record.status === 'accepted' ? 'already_accepted' : record.status,
    code: record.refusalCode,
    detail: record.detail,
    retryable: false,
  };
}
