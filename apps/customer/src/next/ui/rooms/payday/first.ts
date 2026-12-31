/** The three things somebody opens this sheet for: what comes in, what is promised, and what is left. Nothing is added up that wasn't read. */
import { dayDate, weekdayShort } from '../../../../shared/time.ts';
import { add, cmp, isZero, sub } from '../../../base/dec.ts';
import type { Dec } from '../../../plug.ts';
import type { DueBill, PaydayPlan } from '../../../plug/payday.ts';

export interface Told {
  /** An amount, or null where `words` answers instead. */
  readonly sum: Dec | null;
  /** Stands where the amount would. */
  readonly words: string;
  /** Those words are a figure themselves, as 25% is. */
  readonly figure?: true;
  /** Its name, where the amount is another thing than the usual one. */
  readonly name?: string;
  /** What is missing is told to the cent above: with a cent less the bill would still wait. */
  readonly missing?: true;
  /** Under it. `[amount]` parts are written by the one who draws, so that hiding amounts hides them too. */
  readonly under: readonly (string | { readonly of: Dec })[];
}
export const dayOf = (at: string | number): string => `${weekdayShort(at)} ${dayDate(at)}`;

/** The payday that waits for a yes. An older one that was never checked against the losses isn't one. */
export function readyOf({ moves, rule }: PaydayPlan): { readonly move: PaydayPlan['moves'][number] | undefined; readonly may: boolean } {
  const move = moves.find((m) => m.status === 'prepared' && m.source === 'rule');
  return {
    move,
    may:
      !!move &&
      (rule?.earnings === 'fixed' ||
        rule?.earnings === 'share' ||
        (rule?.earnings === 'legacy' && !!rule.earningOwner && rule.earningOwner.toLowerCase() === move.owner?.toLowerCase())),
  };
}
export function comesIn(plan: PaydayPlan): Told {
  const { rule } = plan,
    { move, may } = readyOf(plan);
  if (move && may) return { sum: move.amount, words: '', under: ['waiting for your yes, its fee included'] };
  if (move && rule?.earnings !== 'paused')
    return { sum: null, words: 'On hold', under: ['An older payday that wasn’t checked against your losses'] };
  if (!rule) return { sum: null, words: 'Nothing yet', under: ['You haven’t chosen a Friday'] };
  if (rule.earnings === 'paused') return { sum: null, words: 'Paused', under: ['No Friday pays out until you choose one again'] };
  if (plan.paydayUnread) return { sum: null, words: 'Can’t be checked', under: ['Not all of your trading results can be read'] };
  const when = dayOf(rule.nextRunAt);
  if (rule.earnings === 'share') return { sum: null, words: `${rule.cap}%`, figure: true, under: [`of new wins, on ${when}`] };
  return { sum: rule.cap, name: 'Comes in, at most', words: '', under: [`from new wins, on ${when}`] };
}

const open = (b: DueBill): boolean => b.stage === 'waiting' || b.stage === 'reserved' || b.stage === 'checking';
const total = (all: readonly DueBill[]): Dec => add('0', ...all.map((b) => b.amount));
const named = (all: readonly DueBill[]): string => (all.length === 1 ? all[0]!.name : `${all.length} bills`);

export function promised(bills: readonly DueBill[] | undefined): Told {
  if (!bills) return { sum: null, words: 'Can’t be read', under: ['Your bills aren’t there right now'] };
  const all = bills.filter(open),
    waits = all.filter((b) => b.stage === 'waiting'),
    asked = all.filter((b) => b.stage === 'checking');
  if (!all.length) return { sum: '0', words: '', under: ['No bill is waiting to be paid'] };
  return {
    sum: total(all),
    words: '',
    under: waits.length
      ? [{ of: total(waits) }, ' of it isn’t set aside yet']
      : asked.length
        ? [{ of: total(asked) }, ' of it is still being checked']
        : [`Set aside for ${named(all)}`],
  };
}
/**
 * Free Spending is without what is set aside already. What still waits to be set aside comes off it here, so nobody spends it twice.
 * `inSpending` null: it can't be read. Undefined: this person has no Spending yet.
 */
export function leftOver(inSpending: Dec | null | undefined, bills: readonly DueBill[] | undefined): Told {
  if (inSpending === null) return { sum: null, words: 'Can’t be read', under: ['Free Spending isn’t there right now'] };
  if (inSpending === undefined && !bills?.some((b) => b.stage === 'waiting'))
    return { sum: null, words: 'Nothing yet', under: ['Your Spending is still empty'] };
  const free = inSpending ?? '0';
  if (!bills) return { sum: free, words: '', under: ['Free in Spending, without knowing your bills'] };
  const waits = bills.filter((b) => b.stage === 'waiting'),
    asked = bills.filter((b) => b.stage === 'checking'),
    need = total(waits),
    after = sub(free, need);
  if (cmp(after, '0') < 0)
    return { sum: sub(need, free), name: 'Still missing', missing: true, words: '', under: [`in Spending, for ${named(waits)}`] };
  if (asked.length)
    return { sum: after, words: '', under: [`in Spending, while ${named(asked)} ${asked.length === 1 ? 'is' : 'are'} being checked`] };
  return {
    sum: after,
    words: '',
    under: [
      !isZero(need)
        ? `to spend, once ${named(waits)} ${waits.length === 1 ? 'is' : 'are'} set aside`
        : bills.some((b) => b.stage === 'reserved')
          ? 'to spend, your bills are already out of it'
          : 'free in Spending',
    ],
  };
}
