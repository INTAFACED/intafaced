/**
 * Notify L3 — combined mute + digest prefs (TRK-ops.notifications).
 *
 * Single pure view for dispatch: critical always immediate and never muted;
 * non-critical may mute channels and/or batch into digests.
 */

import { isChannelMuted, type ChannelMutePrefs, type MuteableChannel, type NotifySeverity, EMPTY_MUTE_PREFS } from './mute.js';
import { DEFAULT_DIGEST_PREFS, mayEnterDigest, shouldSendImmediate, type DigestPrefs } from './digest.js';

export type CombinedNotifyPrefs = {
  readonly mute: ChannelMutePrefs;
  readonly digest: DigestPrefs;
};

export const DEFAULT_COMBINED_PREFS: CombinedNotifyPrefs = {
  mute: EMPTY_MUTE_PREFS,
  digest: DEFAULT_DIGEST_PREFS,
};

export type DeliveryDecision =
  | { readonly action: 'send_now'; readonly channel: MuteableChannel | 'inapp' }
  | { readonly action: 'hold_digest'; readonly channel: MuteableChannel }
  | { readonly action: 'skip_muted'; readonly channel: MuteableChannel }
  | { readonly action: 'inapp_only' };

/**
 * Decide out-of-app delivery for one channel.
 * inapp is never muted and never digests (inbox lands immediately).
 */
function decideChannelDelivery(prefs: CombinedNotifyPrefs, channel: MuteableChannel | 'inapp', severity: NotifySeverity): DeliveryDecision {
  if (channel === 'inapp') {
    return { action: 'send_now', channel: 'inapp' };
  }
  if (isChannelMuted(prefs.mute, channel, severity)) {
    return { action: 'skip_muted', channel };
  }
  if (!shouldSendImmediate(prefs.digest, severity) && mayEnterDigest(severity)) {
    return { action: 'hold_digest', channel };
  }
  return { action: 'send_now', channel };
}

/**
 * L3 — plan delivery for a multi-channel fanout in one pass.
 * Channels list is caller-owned; missing channels are not invented.
 */
export function planFanoutDelivery(
  prefs: CombinedNotifyPrefs,
  channels: readonly (MuteableChannel | 'inapp')[],
  severity: NotifySeverity,
): readonly DeliveryDecision[] {
  return channels.map((ch) => decideChannelDelivery(prefs, ch, severity));
}

/**
 * L3 — summarize a fanout plan by action (operator honesty board).
 * Empty plan → zeros; never invents channels not in the plan.
 */
export type FanoutPlanSummary = {
  readonly sendNow: number;
  readonly holdDigest: number;
  readonly skipMuted: number;
  readonly total: number;
};

/** L3 — channels that should send immediately (no invent missing channels). */
export function channelsToSendNow(plan: readonly DeliveryDecision[]): readonly (MuteableChannel | 'inapp')[] {
  return plan.filter((d): d is Extract<DeliveryDecision, { action: 'send_now' }> => d.action === 'send_now').map((d) => d.channel);
}

export const NOTIFY_COMBINED_PAGE_LIMIT_UNSET = 'notify.combined_page_limit_unset' as const;

/** Combined plan page size unpublished. Blank is not `all.length`. */
export class NotifyCombinedPageLimitUnsetError extends Error {
  readonly code = NOTIFY_COMBINED_PAGE_LIMIT_UNSET;
  constructor() {
    super(NOTIFY_COMBINED_PAGE_LIMIT_UNSET);
    this.name = 'NotifyCombinedPageLimitUnsetError';
  }
}

/**
 * Owner-published combined plan page size.
 * Blank / non-finite / <1 refuses. Never invent `all.length` / `plan.length`.
 * A tRPC door maps this to PRECONDITION_FAILED (same as notify.list).
 */
export function assertCombinedPageLimit(limit: number | null | undefined): number {
  if (limit === undefined || limit === null || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new NotifyCombinedPageLimitUnsetError();
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new NotifyCombinedPageLimitUnsetError();
  }
  return n;
}

export const NOTIFY_COMBINED_PAGE_OFFSET_UNSET = 'notify.combined_page_offset_unset' as const;

/** Combined plan page offset is non-finite. Omitted stays 0. Never invent a page. */
export class NotifyCombinedPageOffsetUnsetError extends Error {
  readonly code = NOTIFY_COMBINED_PAGE_OFFSET_UNSET;
  constructor() {
    super(NOTIFY_COMBINED_PAGE_OFFSET_UNSET);
    this.name = 'NotifyCombinedPageOffsetUnsetError';
  }
}

/**
 * Combined plan page offset.
 * Omitted stays 0. Non-finite refuses. Finite values floor and clamp at 0.
 * Never invent a page size.
 */
export function assertCombinedPageOffset(offset: number | null | undefined): number {
  if (offset === undefined || offset === null) return 0;
  if (typeof offset !== 'number' || !Number.isFinite(offset)) {
    throw new NotifyCombinedPageOffsetUnsetError();
  }
  return Math.max(0, Math.floor(offset));
}

/** L3 — page plan decisions. Empty → []. Omit limit refuses. Non-finite offset refuses. */
export function pagePlanDecisions(
  plan: readonly DeliveryDecision[],
  options: { offset?: number; limit?: number } = {},
): readonly DeliveryDecision[] {
  const offset = assertCombinedPageOffset(options.offset);
  const limit = assertCombinedPageLimit(options.limit);
  return plan.slice(offset, offset + limit);
}

/** L3 — page send channels. Empty → []. Omit limit refuses. Non-finite offset refuses. */
export function pagePlanSendChannels(
  plan: readonly DeliveryDecision[],
  options: { offset?: number; limit?: number } = {},
): readonly (MuteableChannel | 'inapp')[] {
  const all = channelsToSendNow(plan);
  const offset = assertCombinedPageOffset(options.offset);
  const limit = assertCombinedPageLimit(options.limit);
  return all.slice(offset, offset + limit);
}

/** L3 — safe page plan decisions with clamped bounds. */
export function safePagePlanDecisions(plan: readonly DeliveryDecision[], offset: number, limit: number): readonly DeliveryDecision[] {
  if (!Number.isFinite(offset) || !Number.isFinite(limit)) return [];
  const o = Math.max(0, Math.min(plan.length, Math.floor(offset)));
  const l = Math.max(0, Math.min(plan.length - o, Math.floor(limit)));
  return plan.slice(o, o + l);
}

/**
 * Topics the service already writes as the first segment of `kind`
 * (`trade.fill`, `bank.margin_call`, …). A kind outside this list has no
 * per-topic choice.
 */
export const NOTIFY_TOPICS = ['trade', 'p2p', 'identity', 'bank', 'token', 'agents'] as const;
export type NotifyTopic = (typeof NOTIFY_TOPICS)[number];

export function isNotifyTopic(value: string): value is NotifyTopic {
  return (NOTIFY_TOPICS as readonly string[]).includes(value);
}

export function topicFromKind(kind: string): NotifyTopic | null {
  const prefix = kind.split('.')[0] ?? '';
  return isNotifyTopic(prefix) ? prefix : null;
}

/** No stored row means the topic is enabled. `false` is an explicit mute. */
export function topicPrefEnabled(stored: boolean | undefined): boolean {
  return stored !== false;
}
