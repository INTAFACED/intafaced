/**
 * "On a bad day" (`day`): reuses the person's own limits (`live/rest/rules.ts` / `plug/rest.ts`).
 *
 * - Says calmly when the person's own daily loss limit is reached (with `[OK]`, quiet until tomorrow).
 * - Offers a daily loss limit ONCE on a losing day, with a sensible exact figure already filled in.
 * - Closing always works: never speaks against a closing, protective, or cancelling draft.
 * - Completely silent for calm accounts.
 */
import { abs, add, cmp, div, isDec, round, sign, sub, toStep } from '../../base/dec.ts';
import { clock, money } from '../../base/format.ts';
import type { Dec, Draft, Known, Time } from '../../plug.ts';
import type { Facts, Line } from '../../plug/lines.ts';
import type { Rules } from '../../plug/rest.ts';

const DAY_MS = 86_400_000;
/** Offer a limit on a losing day once losses are meaningful (1/50 of equity >= $25, or 1/20 >= $5). */
const OFFER_MIN_STANDARD = '25';
const OFFER_MIN_SMALL = '5';
const FIFTIETH = '50';
const TWENTIETH = '20';
const QUARTER = '4';

const val = <T>(k: Known<T> | undefined): T | null => (k && (k.is === 'known' || k.is === 'old') ? k.value : null);

/** Next 00:00 UTC reset timestamp, matching `live/rest/met.ts`. */
const nextUtcDay = (now: Time): Time => (Math.floor(now / DAY_MS) + 1) * DAY_MS;

/** Deterministic UTC calendar day key ("YYYY-MM-DD") with zero external dependencies for REPLAY/Raycast. */
function dayKeyOf(now: Time): string {
  const d = new Date(now);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const n = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${n}`;
}

/** Format a positive dollar figure cleanly: "$300" for whole dollars, "$12.50" when cents matter. */
function usd(amount: Dec): string {
  const up = cmp(amount, '0') > 0 && cmp(amount, '0.01') < 0 ? '0.01' : round(abs(amount), 2, 'ceil');
  const whole = round(up, 0, 'floor') === round(up, 0, 'ceil');
  return `$${money(up, { places: whole ? 0 : 2 })}`;
}

/** Closing, protecting, or cancelling always works and is never slowed or scolded by a daily limit line. */
const isWayOut = (draft: Draft | null | undefined): boolean =>
  draft !== null &&
  draft !== undefined &&
  (draft.do === 'close' || draft.do === 'close all' || draft.do === 'protect' || draft.do === 'protect all' || draft.do === 'cancel');

/** Snap a suggested dollar limit down to a clean round amount so it never promises more risk than 5%. */
function cleanStep(raw: Dec): Dec {
  if (cmp(raw, '1000') >= 0) return toStep(raw, '50', 'floor');
  if (cmp(raw, '200') >= 0) return toStep(raw, '25', 'floor');
  if (cmp(raw, '50') >= 0) return toStep(raw, '10', 'floor');
  if (cmp(raw, '10') >= 0) return toStep(raw, '5', 'floor');
  const floored = toStep(raw, '1', 'floor');
  return cmp(floored, '1') >= 0 ? floored : '1';
}

/** Safe money already reserved (explicit `safeMoney` or unlocked `bills`), in exact `Dec`, or `null` when bills are unread. */
function safeMoneyOf(facts: Facts): Dec | null {
  if (facts.bills && facts.bills.is !== 'known') return null;
  let billsSum: Dec = '0';
  if (facts.bills && facts.bills.is === 'known') {
    for (const bill of facts.bills.value) {
      if (!bill.locked && isDec(bill.amount) && sign(bill.amount) > 0) billsSum = add(billsSum, bill.amount);
    }
  }
  if (facts.safeMoney && isDec(facts.safeMoney) && sign(facts.safeMoney) > 0) {
    return cmp(facts.safeMoney, billsSum) >= 0 ? facts.safeMoney : billsSum;
  }
  return billsSum;
}

/** Sensible daily loss limit pre-filled from equity and safe money (exact `Dec`, never a float). */
export function suggestDayLimit(equity: Dec, safeMoney: Dec = '0'): Dec | null {
  if (!isDec(equity) || sign(equity) <= 0) return null;
  const base = div(equity, TWENTIETH, 'floor');
  const riskable = isDec(safeMoney) && sign(safeMoney) > 0 && cmp(equity, safeMoney) > 0 ? sub(equity, safeMoney) : equity;
  const capped = div(riskable, QUARTER, 'floor');
  const raw = cmp(base, capped) <= 0 ? base : capped;
  return cleanStep(cmp(raw, '1') >= 0 ? raw : '1');
}

/**
 * From when a loss counts, on the reader's own clock. A day of a limit begins at 00:00 UTC, which is eight in the morning in Bali, and "In the last 24
 * hours" stands on the same page with another sum.
 */
function sinceOf({ since }: Rules['today'], now: Time): string {
  if (since === undefined || !Number.isFinite(since)) return 'today';
  const isToday = new Date(since).toDateString() === new Date(now).toDateString();
  return `since ${clock(since).slice(0, 5)}${isToday ? '' : ' yesterday'}`;
}

/** True when today's loss is a real losing day rather than small noise on a calm account. */
function isBadDay(lost: Dec, equity: Dec): boolean {
  const standardThreshold = div(equity, FIFTIETH, 'ceil');
  if (cmp(lost, OFFER_MIN_STANDARD) >= 0 && cmp(lost, standardThreshold) >= 0) return true;
  const smallThreshold = div(equity, TWENTIETH, 'ceil');
  return cmp(lost, OFFER_MIN_SMALL) >= 0 && cmp(lost, smallThreshold) >= 0;
}

/**
 * Pure speaker for "On a bad day" (`day`).
 * - Calmly tells the person when their own daily loss limit is reached (with `[OK]`).
 * - Offers a daily loss limit once on a losing day when none is set yet.
 * - Completely silent when calm, watching, or closing.
 */
export function day(facts: Facts): Line | null {
  if (facts.mode === 'watching') return null;
  if (isWayOut(facts.draft)) return null;

  const rules = val(facts.rules);
  if (!rules) return null;

  const limit = rules.dayLoss.now;
  const dayKey = dayKeyOf(facts.now);

  // 1. The person has set their own daily loss limit.
  if (limit !== null) {
    if (!isDec(limit.most) || sign(limit.most) <= 0) return null;
    const until = rules.met?.rule === 'dayLoss' ? rules.met.until : rules.today.until;
    if (!Number.isFinite(until) || until <= facts.now) return null;

    const lost = rules.today.lost;
    const metDay = rules.met?.rule === 'dayLoss';

    // If today's loss cannot be read while a limit is active (and met/hard), say so honestly instead of guessing zero.
    if (lost === null) {
      if (!metDay && !limit.hard) return null;
      return {
        id: `day:unread:${dayKey}`,
        moment: 'day',
        urgency: 'day-limit',
        words: limit.hard
          ? `Today’s loss can’t be read right now, so your ${usd(limit.most)} limit holds until it can. Closing still works.`
          : `Today’s loss can’t be read right now.`,
        button: 'Got it',
        press: null,
        stake: limit.most,
        until,
        unread: true,
        figures: [{ name: 'day_limit', amount: limit.most, unit: 'USDC' }],
      };
    }

    if (!isDec(lost)) return null;
    const reachedByLoss = cmp(lost, limit.most) >= 0;
    if (!reachedByLoss && !metDay) return null;

    const shownLoss = reachedByLoss ? lost : limit.most;
    const when = sinceOf(rules.today, facts.now);
    if (sign(shownLoss) <= 0) return null;

    const words = reachedByLoss
      ? cmp(lost, limit.most) === 0
        ? limit.hard
          ? `Lost ${usd(lost)} ${when}, the limit you set. No new trades until tomorrow.`
          : `Lost ${usd(lost)} ${when}, the limit you set. Closing still works.`
        : limit.hard
          ? `Lost ${usd(lost)} ${when}, past the ${usd(limit.most)} limit you set. No new trades until tomorrow.`
          : `Lost ${usd(lost)} ${when}, past the ${usd(limit.most)} limit you set. Closing still works.`
      : `Reached the ${usd(limit.most)} limit you set today. No new trades until tomorrow.`;

    return {
      id: `day:reached:${dayKey}`,
      moment: 'day',
      urgency: 'day-limit',
      words,
      button: 'Got it',
      press: null,
      stake: shownLoss,
      until,
      figures: [
        { name: 'lost_today', amount: shownLoss, unit: 'USDC' },
        { name: 'day_limit', amount: limit.most, unit: 'USDC' },
      ],
    };
  }

  // 2. No daily limit is set yet (and none is pending): offer one ONCE on a genuinely losing day.
  if (rules.dayLoss.coming !== null || facts.dayLimitOffered) return null;

  const account = val(facts.account);
  if (!account || account.unread?.includes('equity') || !isDec(account.equity) || sign(account.equity) <= 0) return null;

  // Only the sum that the limit itself goes by. What is open in all, or the last 24 hours, are other sums, and neither is what today cost.
  const lostToday = rules.today.lost;
  if (lostToday === null || !isDec(lostToday) || !isBadDay(lostToday, account.equity)) return null;

  const safeReserved = safeMoneyOf(facts);
  if (safeReserved === null) return null;

  const suggested = suggestDayLimit(account.equity, safeReserved);
  // One that is passed already would stop every new trade the moment it is set, and the button doesn't say that.
  if (suggested === null || cmp(lostToday, suggested) >= 0) return null;

  const until = Number.isFinite(rules.today.until) && rules.today.until > facts.now ? rules.today.until : nextUtcDay(facts.now);

  return {
    id: 'day:offer',
    moment: 'day',
    urgency: 'day-limit',
    words: `You’ve lost ${usd(lostToday)} ${sinceOf(rules.today, facts.now)} with no daily limit.`,
    button: `Set ${usd(suggested)} limit`,
    press: { open: 'day-limit', most: suggested },
    stake: lostToday,
    until,
    figures: [
      { name: 'lost_today', amount: lostToday, unit: 'USDC' },
      { name: 'suggested_limit', amount: suggested, unit: 'USDC' },
    ],
  };
}
