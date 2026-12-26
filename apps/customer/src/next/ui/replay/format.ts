/**
 * Exact display formatting and plain trader wording for ten-minute twin-future replays.
 * Every cent rounding uses exact 18-decimal bigint math from `base/dec.ts`.
 */
import { abs, cmp, div, places, round, sub } from '../../base/dec';
import { utcDay } from '../../base/shared';
import { aStop, stopNoun } from '../../base/stop-words';
import type { Dec, Side } from '../../plug';
import type { ReplayDecision, ReplayPosition } from '../../plug/replay';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** Formats a decimal string with thousands separators and exact fixed decimals (no float rounding). */
export function fixedDec(value: Dec, decimals: number): string {
  const r = round(value, decimals, 'half-up');
  const negative = r.startsWith('-');
  const raw = negative ? r.slice(1) : r;
  const [whole = '0', frac = ''] = raw.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const body = decimals > 0 ? `${grouped}.${frac.padEnd(decimals, '0').slice(0, decimals)}` : grouped;
  return negative && body !== `0${decimals > 0 ? `.${'0'.repeat(decimals)}` : ''}` ? `−${body}` : body;
}

/** Exact dollar amount to the cent: "$4,297.50" or "−$452.50". */
export function usd(value: Dec): string {
  const s = fixedDec(value, 2);
  return s.startsWith('−') ? `−$${s.slice(1)}` : `$${s}`;
}

/** Exact signed dollar amount to the cent: "+$1,659.75", "−$42.10", "$0.00". */
export function signedUsd(value: Dec): string {
  const r = round(value, 2, 'half-up');
  const c = cmp(r, '0');
  if (c === 0) return '$0.00';
  const mag = fixedDec(abs(r), 2);
  return c > 0 ? `+$${mag}` : `−$${mag}`;
}

/** Splits a signed or unsigned dollar string into whole-dollar head and `.cc` cents for quiet-cent hero typography. */
export function splitUsd(formatted: string): { readonly head: string; readonly cents: string } {
  const dot = formatted.lastIndexOf('.');
  if (dot < 0) return { head: formatted, cents: '' };
  return { head: formatted.slice(0, dot), cents: formatted.slice(dot) };
}

/** Exact compact signed dollar for tight phone market chips: "+$157.6K", "−$1.2K", "+$767". */
export function compactSignedUsd(value: Dec): string {
  const r = round(value, 2, 'half-up');
  const c = cmp(r, '0');
  if (c === 0) return '$0';
  const mag = abs(r);
  const sign = c > 0 ? '+' : '−';
  if (cmp(mag, '1000000') >= 0) return `${sign}$${fixedDec(div(mag, '1000000', 'half-up'), 2)}M`;
  if (cmp(mag, '1000') >= 0) return `${sign}$${fixedDec(div(mag, '1000', 'half-up'), 1)}K`;
  if (cmp(mag, '100') >= 0) return `${sign}$${fixedDec(mag, 0)}`;
  return `${sign}$${fixedDec(mag, 2)}`;
}

export const quantity = (value: Dec) => fixedDec(value, places(value));

/** Formats a market price respecting its tick precision cleanly. */
export function px(value: Dec, tick?: Dec): string {
  const decimals = Math.max(places(value), tick ? places(tick) : 0);
  return `$${fixedDec(value, decimals)}`;
}

/** HH:MM or HH:MM:SS in the person's own time, as everywhere else in the app and on the chart beside it. */
export function clock(ms: number, withSeconds = false): string {
  const d = new Date(ms);
  return [d.getHours(), d.getMinutes(), ...(withSeconds ? [d.getSeconds()] : [])].map((n) => String(n).padStart(2, '0')).join(':');
}
const date = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
};
/** "25 Dec, 15:45". */
export const dateTime = (ms: number): string => `${date(ms)}, ${clock(ms)}`;
/** "25 Dec, 15:45–15:55". */
export const dateWindow = (startMs: number, endMs: number): string => `${dateTime(startMs)}–${clock(endMs)}`;
/** The service names a moment in UTC, "24 Dec 2026, 18:15 UTC" or, on the same UTC day as `now`, "18:15 UTC". Said here in the person's own time. */
export const inOwnTime = (words: string, now: number = Date.now()): string =>
  words.replace(/(?:(\d{1,2} [A-Z][a-z]{2} \d{4}), )?(\d{2}:\d{2}) UTC/g, (said: string, on: string | undefined, at: string) => {
    const ms = Date.parse(on ? `${on} ${at} UTC` : `${utcDay(now)}T${at}:00Z`);
    return Number.isNaN(ms) ? said : on ? dateTime(ms) : clock(ms);
  });

/** Tone class for signed dollar values without relying on colour alone. */
export function deltaTone(value: Dec): 'up' | 'down' | 'flat' {
  const r = round(value, 2, 'half-up');
  const c = cmp(r, '0');
  return c > 0 ? 'up' : c < 0 ? 'down' : 'flat';
}

/** "xyz:ANT-PERP" is ANT, as everywhere else in the app. */
export function coinOf(symbol: string): string {
  return symbol.replace(/^[^:]*:/, '').replace(/-PERP$/, '');
}
/** The service's own sentences name such a market with the place it came from: "Bought 3 xyz:ANT". Here it is ANT too. */
export const plainNames = (words: string): string => words.replace(/\b[a-z][a-z0-9]*:(?=[A-Za-z0-9])/g, '');

/** The side of the trade that a decision is about. */
export const sideIn = (decision: ReplayDecision, held: readonly ReplayPosition[]): Side | undefined =>
  decision && 'symbol' in decision ? held.find((p) => p.symbol === decision.symbol)?.side : undefined;

/** Natural trader label for a decision — never "Future B" or "B". */
export function decisionLabel(decision: ReplayDecision, fallback?: string, side?: Side): string {
  if (!decision) return 'Do nothing';
  switch (decision.kind) {
    case 'close_all':
      return 'Close everything';
    case 'protect': {
      const c = coinOf(decision.symbol);
      if (decision.stopAction === 'set' && decision.stopPrice) return `${c} ${stopNoun(side)} at ${px(decision.stopPrice)}`;
      if (decision.stopAction === 'entry') return `${c} ${stopNoun(side)} at entry`;
      if (decision.stopAction === 'none') return `Remove ${c} ${stopNoun(side)}`;
      if (decision.targetAction === 'set' && decision.targetPrice) return `${c} target at ${px(decision.targetPrice)}`;
      if (decision.targetAction === 'none') return `Remove ${c} target`;
      return fallback || `Update ${c} exits`;
    }
    case 'close': {
      const c = coinOf(decision.symbol);
      const part = cmp(decision.share, '1') === 0 ? c : cmp(decision.share, '0.5') === 0 ? `half of ${c}` : `part of ${c}`;
      return decision.orderType === 'limit' && decision.price ? `Close ${part} at ${px(decision.price)}` : `Close ${part}`;
    }
    case 'open': {
      const c = coinOf(decision.symbol);
      const verb = decision.side === 'long' ? 'Long' : 'Short';
      return `${verb} ${quantity(decision.size)} ${c}`;
    }
    case 'flip':
      return `Reverse ${coinOf(decision.symbol)}`;
    case 'leverage':
      return `${coinOf(decision.symbol)} ${decision.leverage}× ${decision.marginMode}`;
    case 'margin':
      return `${decision.direction === 'add' ? 'Add' : 'Remove'} ${usd(decision.amount)} ${coinOf(decision.symbol)} margin`;
    case 'cancel':
      return decision.symbol ? `Cancel ${coinOf(decision.symbol)} orders` : 'Cancel open orders';
  }
}

/** Natural gerund phrase for the receipt's leading sentence: "Closing everything". `side` is the side of the trade that the decision was about. */
export function decisionGerund(decision: ReplayDecision, fallback?: string, side?: Side): string {
  if (!decision) return 'Doing nothing';
  switch (decision.kind) {
    case 'close_all':
      return 'Closing everything';
    case 'protect': {
      const c = coinOf(decision.symbol);
      if (decision.stopAction === 'set' && decision.stopPrice) return `Setting ${aStop(side)} on ${c} at ${px(decision.stopPrice)}`;
      if (decision.stopAction === 'entry') return `Moving the ${c} ${stopNoun(side)} to entry`;
      if (decision.stopAction === 'none') return `Removing the ${c} ${stopNoun(side)}`;
      if (decision.targetAction === 'set' && decision.targetPrice) return `Setting a target on ${c} at ${px(decision.targetPrice)}`;
      if (decision.targetAction === 'none') return `Removing the ${c} target`;
      return fallback || `Updating ${c} exits`;
    }
    case 'close': {
      const c = coinOf(decision.symbol);
      const part = cmp(decision.share, '1') === 0 ? c : cmp(decision.share, '0.5') === 0 ? `half of ${c}` : `part of ${c}`;
      return decision.orderType === 'limit' && decision.price ? `Closing ${part} at ${px(decision.price)}` : `Closing ${part}`;
    }
    case 'open': {
      const c = coinOf(decision.symbol);
      return `${decision.side === 'long' ? 'Going long' : 'Shorting'} ${quantity(decision.size)} ${c}`;
    }
    case 'flip':
      return `Reversing ${coinOf(decision.symbol)}`;
    case 'leverage':
      return `Setting ${coinOf(decision.symbol)} to ${decision.leverage}× ${decision.marginMode}`;
    case 'margin':
      return `${decision.direction === 'add' ? 'Adding' : 'Removing'} ${usd(decision.amount)} of ${coinOf(decision.symbol)} margin`;
    case 'cancel':
      return decision.symbol ? `Cancelling ${coinOf(decision.symbol)} orders` : 'Cancelling open orders';
  }
}

/**
 * What a decision came to, in one sentence: who, what it did, and the sum. Doing nothing is held against closing, so its sentence is that one turned
 * round. `sum` is null where nothing changed.
 */
export function verdictOf(
  decision: ReplayDecision,
  difference: Dec,
  side?: Side,
  gerund = decisionGerund(decision, undefined, side),
): { readonly who: string; readonly did: string; readonly sum: Dec | null; readonly good: boolean } {
  const made = decision ? difference : sub('0', difference),
    c = cmp(round(made, 2, 'half-up'), '0'),
    who = !decision
      ? 'Doing nothing'
      : decision.kind === 'close'
        ? 'Closing'
        : decision.kind === 'flip'
          ? 'Reversing'
          : decision.kind === 'protect' && decision.stopAction === 'set' && decision.stopPrice
            ? `Your ${stopNoun(side)} at ${px(decision.stopPrice)}`
            : gerund;
  return c === 0
    ? { who, did: 'made no difference', sum: null, good: true }
    : { who, did: c > 0 ? 'saved you' : 'cost you', sum: abs(made), good: c > 0 };
}

/** The same about a real account that somebody only looks at. What became of it is its past, and nobody saved it anything. */
export function pastOf(decision: ReplayDecision, difference: Dec, many: boolean, side?: Side): ReturnType<typeof verdictOf> {
  const it = verdictOf(decision, difference, side);
  return {
    ...it,
    // Of several trades it says which one was closed.
    who:
      many && decision?.kind === 'close'
        ? `Closing ${coinOf(decision.symbol)}`
        : decision?.kind === 'protect'
          ? `That ${stopNoun(side)}`
          : it.who,
    did: it.sum === null ? it.did : it.good ? 'would have saved' : 'would have cost',
  };
}

/** Removes any internal "A · " or "B · " prefixes from engine event wording for trader-facing copy. */
export function plainEventWords(words: string): string {
  return plainNames(words.replace(/^(?:Future\s+)?[AB]\s*·\s*/i, ''));
}
