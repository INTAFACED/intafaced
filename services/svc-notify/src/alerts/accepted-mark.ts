import type { MarkQuote, MarkSource } from './types.js';

export const ALERT_MARK_MAX_AGE_MS = 300_000;

export const ALERT_MARK_FUTURE_SLACK_MS = 30_000;

export type AlertChannelStatusSlice = {
  readonly channel: string;
  readonly required: boolean;
  readonly available: boolean;
  readonly reason: string | null;
};

export type OutOfAppRequiredRefusal = {
  readonly code: 'channel.not_configured' | 'channel.disabled';
  readonly detail: string;
};

export function refuseIfMarkAged(quote: MarkQuote, now: Date): MarkQuote {
  if (quote.kind !== 'ok') return quote;
  const ageMs = now.getTime() - quote.at.getTime();
  if (ageMs > ALERT_MARK_MAX_AGE_MS) {
    return {
      kind: 'unavailable',
      reason: 'stale',
      detail: `mark is ${Math.round(ageMs / 1_000)}s old, limit ${ALERT_MARK_MAX_AGE_MS / 1_000}s`,
    };
  }
  if (ageMs < -ALERT_MARK_FUTURE_SLACK_MS) {
    return {
      kind: 'unavailable',
      reason: 'refused',
      detail: `mark is dated ${Math.round(-ageMs / 1_000)}s in the future`,
    };
  }
  return quote;
}

export function acceptAlertMark(source: Pick<MarkSource, 'kind'>, quote: MarkQuote | null | undefined, now: Date = new Date()): MarkQuote {
  if (source.kind === 'dark') {
    if (quote?.kind === 'unavailable') {
      return quote;
    }
    return {
      kind: 'unavailable',
      reason: 'dark',
      detail: 'mark source is dark — refuse rather than invent',
    };
  }
  if (quote == null) {
    return {
      kind: 'unavailable',
      reason: 'refused',
      detail: 'absent mark — refuse rather than invent',
    };
  }
  return refuseIfMarkAged(quote, now);
}

export function outOfAppRequiredRefusal(statuses: readonly AlertChannelStatusSlice[]): OutOfAppRequiredRefusal | null {
  for (const row of statuses) {
    if (row.channel === 'inapp') continue;
    if (!row.required) continue;
    if (row.reason === 'channel.unprobed') continue;
    if (row.available) continue;
    const code = row.reason === 'channel.disabled' ? 'channel.disabled' : 'channel.not_configured';
    return { code, detail: `${row.channel}:${row.reason ?? 'channel.not_configured'}` };
  }
  return null;
}
