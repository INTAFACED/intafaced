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

export function planFanoutDelivery(
  prefs: CombinedNotifyPrefs,
  channels: readonly (MuteableChannel | 'inapp')[],
  severity: NotifySeverity,
): readonly DeliveryDecision[] {
  return channels.map((ch) => decideChannelDelivery(prefs, ch, severity));
}

export type FanoutPlanSummary = {
  readonly sendNow: number;
  readonly holdDigest: number;
  readonly skipMuted: number;
  readonly total: number;
};

export function channelsToSendNow(plan: readonly DeliveryDecision[]): readonly (MuteableChannel | 'inapp')[] {
  return plan.filter((d): d is Extract<DeliveryDecision, { action: 'send_now' }> => d.action === 'send_now').map((d) => d.channel);
}

const NOTIFY_COMBINED_PAGE_LIMIT_UNSET = 'notify.combined_page_limit_unset' as const;

export class NotifyCombinedPageLimitUnsetError extends Error {
  readonly code = NOTIFY_COMBINED_PAGE_LIMIT_UNSET;
  constructor() {
    super(NOTIFY_COMBINED_PAGE_LIMIT_UNSET);
    this.name = 'NotifyCombinedPageLimitUnsetError';
  }
}

function assertCombinedPageLimit(limit: number | null | undefined): number {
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

export class NotifyCombinedPageOffsetUnsetError extends Error {
  readonly code = NOTIFY_COMBINED_PAGE_OFFSET_UNSET;
  constructor() {
    super(NOTIFY_COMBINED_PAGE_OFFSET_UNSET);
    this.name = 'NotifyCombinedPageOffsetUnsetError';
  }
}

export function assertCombinedPageOffset(offset: number | null | undefined): number {
  if (offset === undefined || offset === null) return 0;
  if (typeof offset !== 'number' || !Number.isFinite(offset)) {
    throw new NotifyCombinedPageOffsetUnsetError();
  }
  return Math.max(0, Math.floor(offset));
}

export function pagePlanDecisions(
  plan: readonly DeliveryDecision[],
  options: { offset?: number; limit?: number } = {},
): readonly DeliveryDecision[] {
  const offset = assertCombinedPageOffset(options.offset);
  const limit = assertCombinedPageLimit(options.limit);
  return plan.slice(offset, offset + limit);
}

export function pagePlanSendChannels(
  plan: readonly DeliveryDecision[],
  options: { offset?: number; limit?: number } = {},
): readonly (MuteableChannel | 'inapp')[] {
  const all = channelsToSendNow(plan);
  const offset = assertCombinedPageOffset(options.offset);
  const limit = assertCombinedPageLimit(options.limit);
  return all.slice(offset, offset + limit);
}

export function safePagePlanDecisions(plan: readonly DeliveryDecision[], offset: number, limit: number): readonly DeliveryDecision[] {
  if (!Number.isFinite(offset) || !Number.isFinite(limit)) return [];
  const o = Math.max(0, Math.min(plan.length, Math.floor(offset)));
  const l = Math.max(0, Math.min(plan.length - o, Math.floor(limit)));
  return plan.slice(o, o + l);
}

export const NOTIFY_TOPICS = ['trade', 'p2p', 'identity', 'bank', 'token', 'agents'] as const;
export type NotifyTopic = (typeof NOTIFY_TOPICS)[number];

export function isNotifyTopic(value: string): value is NotifyTopic {
  return (NOTIFY_TOPICS as readonly string[]).includes(value);
}

export function topicFromKind(kind: string): NotifyTopic | null {
  const prefix = kind.split('.')[0] ?? '';
  return isNotifyTopic(prefix) ? prefix : null;
}

export function topicPrefEnabled(stored: boolean | undefined): boolean {
  return stored !== false;
}
