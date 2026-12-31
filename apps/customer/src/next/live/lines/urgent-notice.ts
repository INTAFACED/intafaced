/**
 * Urgent off-screen notices for the two dangers that cannot wait:
 *   1. a forced close that is near (`urgency === 'forced'`)
 *   2. a trade without protection (`urgency === 'unprotected'`)
 *
 * Strict invariants:
 * - ONLY these two urgency tiers may ever fire an off-screen notice.
 * - NEVER a push to trade (any `Draft` with `do === 'open' | 'ladder'` is refused even if mis-tagged).
 * - At most ONCE for the same danger business key (`line.id`, and for a trade that is known also when it was opened).
 * - ONLY for people who allow notices (`alerts.ways` push enabled AND browser Notification permission granted).
 * - Honest scope: this delivers browser/OS notices when the app tab is hidden/backgrounded. Detecting an
 *   unprotected position or cross-margin liquidation proximity when NO page is open at all requires
 *   server-side watchers in `svc-trade` + `svc-notify` (see `OFF_SCREEN_SERVER_GAPS`).
 */
import { isDraft, isUrgentNotice, isValidLine, urgencyOf } from '../../base/one-line.ts';
import type { Time } from '../../plug.ts';
import type { Line } from '../../plug/lines.ts';
import type { Way } from '../../plug/markets.ts';

/** Exact server-side capabilities still required to alert a person when no browser tab is open at all. */
export const OFF_SCREEN_SERVER_GAPS = [
  'svc-trade has no background watcher that checks all linked accounts for perpetual positions without a valid exchange stop (entry-exits.ts only notifies when an entry-attached stop fails to place).',
  'svc-trade has no automatic cross-margin per-position near-liquidation watcher (risk-alerts.ts watches isolated positions only after manual per-symbol opt-in; margin-use-watch.ts tracks whole-account margin-use %, not per-position room).',
  'svc-notify AlertService refuses kind "liquidation_proximity" on venue markets (service.ts:537) and has no NATS consumers for unprotected-position or per-position near-liquidation events.',
] as const;

export interface NoticeMemory {
  /** Danger line IDs already notified in their current active episode (deterministic business keys). */
  readonly sent: readonly string[];
}

export const EMPTY_NOTICE_MEMORY: NoticeMemory = { sent: [] };

export interface NoticeEligibility {
  /** Current clock in UTC ms. */
  readonly now: Time;
  /** True only when the person allowed out-of-app notices in settings AND the browser granted permission. */
  readonly allowed: boolean;
  /** True only when the user is not currently looking at the app (hidden/backgrounded). */
  readonly hidden: boolean;
  /** The one trade this line is about (`tradeKey`), or the line's own `id` where it is about none or nobody knows when it was opened. */
  readonly key?: string;
}

export interface UrgentNoticePayload {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly tag: string;
  readonly market: string | null;
}

export type NoticePlan =
  | { readonly send: true; readonly notice: UrgentNoticePayload; readonly memory: NoticeMemory }
  | { readonly send: false; readonly reason: string; readonly memory: NoticeMemory };

/** True only when the user explicitly opted into push notices in settings AND the browser granted permission. */
export function noticesAllowed(
  ways: readonly Way[] | null | undefined,
  permission: 'unsupported' | 'default' | 'granted' | 'denied',
): boolean {
  if (permission !== 'granted') return false;
  if (!ways || ways.length === 0) return false;
  return ways.some((w) => w.id === 'push' && w.state === 'on');
}

/** True when a line would open a trade — strictly forbidden as an off-screen notice. */
const isTradePush = (line: Line): boolean => isDraft(line.press) && (line.press.do === 'open' || line.press.do === 'ladder');

/**
 * Pure decision + deduplication update for an urgent off-screen notice.
 * Passing `line = null` (or a non-urgent line) clears memory of dangers that are no longer active,
 * while keeping any still-active notified danger deduplicated at most once.
 */
export function planUrgentNotice(line: Line | null, memory: NoticeMemory, { now, allowed, hidden, key }: NoticeEligibility): NoticePlan {
  if (!line) {
    return {
      send: false,
      reason: 'calm',
      memory: memory.sent.length === 0 ? memory : EMPTY_NOTICE_MEMORY,
    };
  }
  if (!isValidLine(line, now)) {
    return { send: false, reason: 'invalid', memory };
  }
  if (line.unread) {
    return { send: false, reason: 'unread', memory };
  }
  if (!isUrgentNotice(line)) {
    return {
      send: false,
      reason: 'not-urgent',
      memory: memory.sent.length === 0 ? memory : EMPTY_NOTICE_MEMORY,
    };
  }
  if (isTradePush(line)) {
    return { send: false, reason: 'trade-push-forbidden', memory };
  }
  const danger = key ?? line.id;
  if (memory.sent.includes(danger)) {
    return { send: false, reason: 'already-sent', memory };
  }
  if (memory.sent.includes(line.id) && !memory.sent.some((sent) => sent.startsWith(`${line.id}@`))) {
    // It was told before anybody knew when the trade was opened: this is that trade, and it isn't told twice.
    return { send: false, reason: 'already-sent', memory: { sent: [...memory.sent, danger] } };
  }
  if (!allowed) {
    return { send: false, reason: 'not-allowed', memory };
  }
  if (!hidden) {
    return { send: false, reason: 'visible', memory };
  }

  const tier = urgencyOf(line);
  const title = tier === 'forced' ? 'Forced close is near' : 'Open trade has no protection';
  const nextMemory: NoticeMemory = { sent: [...new Set([...memory.sent, line.id, danger])] };
  return {
    send: true,
    notice: {
      id: line.id,
      title,
      body: line.words,
      // The push from our server about this trade has the same name (`push-sw.js`), so one danger never rings twice.
      tag: line.market ? `trade:${line.market}:${tier === 'forced' ? 'forced' : 'unprotected'}` : `one-line:${danger}`,
      market: line.market ?? null,
    },
    memory: nextMemory,
  };
}

/** Deliver one OS notification when the browser Notification API is available and granted. */
export function deliverBrowserNotice(notice: UrgentNoticePayload): boolean {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  try {
    new Notification(notice.title, { body: notice.body, tag: notice.tag });
    return true;
  } catch {
    return false;
  }
}
