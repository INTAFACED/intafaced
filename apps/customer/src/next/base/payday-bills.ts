import type { Bill, Dec, Known } from '../plug.ts';
import type { PaydayPlan } from '../plug/payday.ts';
import { cmp, min } from './dec.ts';

/** A stale reserve can't certify coverage. A known reservation has already left free Spending. */
export function billsForReview(existing: Known<readonly Bill[]>, plan: Known<PaydayPlan>, now: number): Known<readonly Bill[]> {
  if (!('value' in existing) || !('value' in plan) || !plan.value.weekly) return existing;
  const value = [...existing.value];
  for (const bill of plan.value.bills ?? []) {
    // One being checked or cancelled says nothing certain about its money: it adds no payment to cover, and their own reminder stays as it is.
    if (bill.stage === 'paid' || bill.stage === 'cancelled' || bill.stage === 'checking' || bill.stage === 'cancelling') continue;
    const dueAt = Date.parse(bill.dueAt);
    if (!Number.isFinite(dueAt)) continue;
    const locked = plan.is === 'known' && bill.stage === 'reserved';
    const same = value.findIndex(
      (b) => b.dueAt === dueAt && b.name === bill.name && cmp(b.amount, bill.amount) === 0 && !b.id.startsWith('dated:'),
    );
    const row = {
      id: 'dated:' + bill.id,
      name: bill.name,
      amount: bill.amount,
      dueAt,
      dueDays: Math.floor(dueAt / 86400000) - Math.floor(now / 86400000),
      locked,
    };
    if (same === -1) value.push(row);
    else value[same] = row;
  }
  return { ...existing, value };
}

/** The balance room is loaded independently. Until its trading read is present, no payday may leave. */
export function paydayLimit(
  plug: import('../plug.ts').Plug & {
    spend?: {
      trading: import('../plug.ts').Live<{ most: Dec | null; words: string | null; to: 'spending' | 'wallet' | null } | null>;
      mayLeave(out: Dec): boolean;
    };
  },
) {
  return plug.spend;
}

/** Where this person's payday goes. An older bank doesn't say, and means Spending. */
export const paydayTo = (plan: Pick<PaydayPlan, 'paydayTo'>): 'wallet' | 'spending' => plan.paydayTo ?? 'spending';

export function matchesPayday(plan: PaydayPlan, key: string, owner: string, amount: string): boolean {
  return (
    plan.weekly === true &&
    (plan.rule?.earnings === 'fixed' ||
      plan.rule?.earnings === 'share' ||
      (plan.rule?.earnings === 'legacy' && plan.rule.earningOwner?.toLowerCase() === owner.toLowerCase())) &&
    plan.moves.some(
      (m) =>
        m.status === 'prepared' &&
        m.source === 'rule' &&
        m.moveKey === key &&
        m.owner?.toLowerCase() === owner.toLowerCase() &&
        cmp(amount, '0') > 0 &&
        cmp(amount, m.amount) <= 0,
    )
  );
}

type Limit = Known<{ most: Dec | null; to: 'spending' | 'wallet' | null } | null>;
export function payable(proposed: Dec, trading: Limit, into: 'wallet' | 'spending' = 'spending'): Dec | null {
  if (trading.is !== 'known' || !trading.value?.to || trading.value.most === null) return null;
  // Without a way into Spending nothing is offered there. Into the wallet the exchange lets go of the same dollars.
  if (into === 'spending' && trading.value.to !== 'spending') return null;
  const gross = min(proposed, trading.value.most);
  return cmp(gross, '0') > 0 ? gross : null;
}

/** A Friday rule owns the win. Pausing it shouldn't start daily prompts again. */
export function dailyWinPrompt(plan: Known<PaydayPlan>): boolean | 'loading' {
  if (plan.is === 'loading') return 'loading';
  if (plan.is !== 'known') return false;
  const { weekly, rule } = plan.value;
  return !weekly || !rule || (rule.earnings === 'legacy' && !rule.earningOwner);
}
