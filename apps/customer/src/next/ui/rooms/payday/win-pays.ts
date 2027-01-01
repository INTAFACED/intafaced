/** What one closed win could pay for, said beside it. Nothing here moves money: the press opens the ordinary review. */
import { noBetter, noLess } from '../../../base/cents.ts';
import { add, cmp, isZero, max, min, sub } from '../../../base/dec.ts';
import type { Dec, Known } from '../../../plug.ts';
import type { Deal } from '../../../plug/deal.ts';
import type { Move } from '../../../plug/money.ts';
import type { PaydayPlan } from '../../../plug/payday.ts';
import type { FromTrading, SpendNow } from '../../../plug/spend.ts';
import { booked } from '../../columns/cents.ts';
import { cash } from '../../columns/kit.tsx';
import { readyOf } from './first.ts';

/** What they get is told to the cent below, what is still needed to the cent above. */
const down = (of: Dec): string => cash(noBetter(of)),
  up = (of: Dec): string => cash(noLess(of));
const WEEK = 7 * 86_400_000;
export interface Seen {
  readonly trading: Known<FromTrading | null>;
  readonly spending: Known<SpendNow | null>;
  readonly plan: Known<PaydayPlan>;
  readonly moves: Known<readonly Move[]>;
  /** The least that may leave trading for Spending. Null: not known. */
  readonly least: Dec | null;
}
export interface WinPays {
  /** What leaves trading, the fee inside it. */
  readonly out: Dec;
  readonly arrives: Dec;
  /** What it does for them, each amount written by whoever draws it. */
  readonly words: string;
  /** Their Friday, which this changes nothing about. Whether it still counts this very win only the bank knows, so nobody says so. */
  readonly friday: string | null;
}

/** Spending got so much from trading since then. What may still be on its way counts, or the same win would be offered twice. */
const paidSince = (moves: readonly Move[], at: number): Dec =>
  add(
    '0',
    ...moves
      .filter(
        (m) =>
          m.startedAt >= at &&
          m.asset === 'USDC' &&
          m.from.where === 'trading' &&
          m.to.where !== 'trading' &&
          m.state !== 'came back' &&
          m.state !== 'stopped',
      )
      .map((m) => m.amount),
  );

/** Null: there is nothing to pay from this trade, or something it needs isn't read. Then no word is said. */
export function winPays(
  d: Pick<Deal, 'is' | 'net' | 'closedAt'>,
  { trading, spending, plan, moves, least }: Seen,
  now: number,
): WinPays | null {
  if (d.is !== 'closed' || d.net === null || d.closedAt === null || now - d.closedAt > WEEK || cmp(d.net, '0') <= 0) return null;
  if (moves.is !== 'known' || trading.is !== 'known' || plan.is !== 'known' || !plan.value.weekly) return null;
  const may = trading.value;
  if (!may || may.to !== 'spending' || may.most === null || may.fee === null) return null;
  const out = min(noBetter(sub(d.net, paidSince(moves.value, d.closedAt))), may.most),
    arrives = sub(out, may.fee);
  if (cmp(arrives, '0') <= 0 || (least !== null && cmp(out, least) < 0)) return null;
  const { rule, bills } = plan.value,
    pocket = spending.is === 'known' ? spending.value?.parts.find((p) => p.pocket === 'spending') : null,
    free = pocket === undefined ? '0' : (pocket?.amount ?? null),
    next = bills?.filter((b) => b.stage === 'waiting').sort((a, b) => Date.parse(a.dueAt) - Date.parse(b.dueAt))[0],
    plainly = `Into Spending, after the ${booked(may.fee)} fee`;
  let words = plainly;
  if (next && free !== null) {
    const needs = max('0', sub(next.amount, free)),
      rest = sub(arrives, needs),
      name = cmp(needs, next.amount) === 0 ? `${next.name}, ${up(needs)}` : `the ${up(needs)} ${next.name} still needs`;
    if (isZero(needs)) words = `${plainly}. ${next.name} is covered already`;
    else if (cmp(rest, '0') < 0) words = `Covers ${down(arrives)} of ${name}`;
    else words = isZero(rest) ? `Covers ${name}` : `Covers ${name}, and leaves you ${down(rest)}`;
  }
  const friday = readyOf(plan.value).may
    ? 'This week’s payday still waits for your yes as well.'
    : rule?.earnings === 'share'
      ? `Your Friday stays as it is: ${rule.cap}% of new wins.`
      : rule?.earnings === 'fixed'
        ? `Your Friday stays as it is: up to ${cash(rule.cap)} from new wins.`
        : null;
  return { out, arrives, words, friday };
}
