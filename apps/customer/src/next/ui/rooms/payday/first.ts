/** The three things somebody opens this sheet for: what comes in, what is promised, and what is left. Nothing is added up that wasn't read. */
import { dayDate, weekdayShort } from '../../../../shared/time.ts';
import { add, cmp, isZero, sub } from '../../../base/dec.ts';
import { noBetter, noLess } from '../../../base/cents.ts';
import { payable, paydayTo } from '../../../base/payday-bills.ts';
import { STOPPED } from '../../../base/stopped.ts';
import type { Dec, Known } from '../../../plug.ts';
import type { DueBill, PaydayPlan } from '../../../plug/payday.ts';
import type { FromTrading, SpendNow } from '../../../plug/spend.ts';
import { cash } from '../../columns/figure.ts';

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
  /** The bills this week's payday pays for, once it has its yes. */
  readonly covers?: string;
  /** Under it. `[amount]` parts are written by the one who draws, so that hiding amounts hides them too. */
  readonly under: readonly (string | { readonly of: Dec })[];
}
/** What is there to the cent below, what is missing to the cent above. */
export const figureOf = ({ sum, missing }: Told): string => (sum === null ? '' : cash((missing ? noLess : noBetter)(sum)));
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
/** This week's payday after its yes, and where it is: "On its way to Spending". */
export interface UnderWay {
  readonly sum: Dec;
  readonly words: string;
}
/**
 * What they can pay with, and what this week's payday brings. Where a payday goes to Spending, that is what lies free there; where it goes into the wallet,
 * all that they can spend. Null: it can't be read. Undefined: there is none.
 */
export interface Money {
  readonly to?: 'wallet' | 'spending';
  readonly inHand: Dec | null | undefined;
  /** After the exchange's fee, and no more than may leave trading now. */
  readonly fromPayday: Dec | null | undefined;
  /** Dollars that have left and haven't arrived yet. */
  readonly enRoute: Dec;
  /** A copied account stands in trading. Their own Spending lies beside it, and "You can spend" has no figure for it. */
  readonly beside?: boolean;
  /** The account is frozen: nothing leaves trading, whatever they say yes to. */
  readonly halted?: boolean;
  /** They stopped payments themselves, and none of it can go. */
  readonly stopped?: boolean;
  /** What of all they can spend may go at this moment, and what keeps the rest. Left out: all of it may, or nobody can tell. */
  readonly goes?: { readonly now: Dec; readonly by: 'limit' | 'stopped' };
}
const yes = (halted: boolean | undefined): string => (halted ? 'once your account is unfrozen and you confirm' : 'once you confirm');
/** What lies free in Spending. Null: it can't be read, or nobody says it here. Undefined: they have no Spending. */
export function inSpending(spending: Known<SpendNow | null>): Dec | null | undefined {
  if (spending.is !== 'known' || spending.value === null) return null;
  return spending.value.parts.find((p) => p.pocket === 'spending')?.amount;
}
/** Their dollars lie in their own wallet and nothing of theirs is in Spending, so no bill can be set aside there. An older reading still says it. */
export const walletAlone = (plan: PaydayPlan, spending: Known<SpendNow | null>): boolean =>
  plan.dollarsIn === 'wallet' && 'value' in spending && !!spending.value && !spending.value.parts.some((p) => p.pocket === 'spending');
/** All that they can pay with. A part that can't be read leaves the whole unknown, for it could pay for the bill that seems to lack. */
export const canSpend = (spending: Known<SpendNow | null>): Dec | null =>
  spending.is !== 'known' || spending.value === null || spending.value.parts.some((p) => p.amount === null) ? null : spending.value.now;
export function moneyOf(
  plan: PaydayPlan,
  spending: Known<SpendNow | null>,
  trading: Known<FromTrading | null>,
  halted = false,
  /** What the way into the wallet costs. Null: nobody says. */
  walletFee: Dec | null = null,
): Money {
  const to = paydayTo(plan),
    { move, may } = readyOf(plan),
    out = move && may ? payable(move.amount, trading, to) : undefined,
    fee = to === 'wallet' ? walletFee : trading.is === 'known' ? (trading.value?.fee ?? null) : null,
    net = out && fee !== null ? sub(out, fee) : null;
  return {
    to,
    inHand: to === 'wallet' ? canSpend(spending) : inSpending(spending),
    beside: spending.is === 'known' && spending.value === null,
    fromPayday: out === undefined ? undefined : net !== null && cmp(net, '0') > 0 ? net : null,
    enRoute: spending.is === 'known' ? (spending.value?.stillComing ?? '0') : '0',
    halted,
    stopped: spending.is === 'known' && !!spending.value?.stopped && isZero(spending.value.today ?? spending.value.now),
    ...(to === 'wallet' && spending.is === 'known' && spending.value?.today !== undefined
      ? { goes: { now: spending.value.today, by: spending.value.stopped ? 'stopped' : 'limit' } as const }
      : {}),
  };
}
export function comesIn(plan: PaydayPlan, { fromPayday: arriving, halted }: Partial<Money> = {}, going?: UnderWay): Told {
  if (going) return { sum: going.sum, words: '', under: [going.words[0]!.toLowerCase() + going.words.slice(1)] };
  const { rule } = plan,
    { move, may } = readyOf(plan);
  if (move && may)
    return arriving
      ? { sum: arriving, words: '', under: [`${yes(halted)}, after the fee`] }
      : { sum: move.amount, words: '', under: [halted ? `${yes(halted)}, fee included` : 'awaiting confirmation, fee included'] };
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

/** `reminders`: how many they noted that nothing is set aside for. They stand in the list below, so nobody says that no bill waits. */
export function promised(bills: readonly DueBill[] | undefined, reminders = 0): Told {
  if (!bills) return { sum: null, words: 'Can’t be read', under: ['Your bills aren’t there right now'] };
  const all = bills.filter(open),
    waits = all.filter((b) => b.stage === 'waiting'),
    asked = all.filter((b) => b.stage === 'checking');
  if (!all.length)
    return { sum: '0', words: '', under: [reminders ? 'Nothing set aside. Reminders aren’t counted' : 'No bill is waiting to be paid'] };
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
 * Where that isn't enough, this week's payday counts too, as much of it as arrives. The words say that it still needs a yes.
 */
export function leftOver(
  { to, inHand, fromPayday, enRoute, halted, stopped, beside, goes }: Money,
  bills: readonly DueBill[] | undefined,
): Told {
  const all = to === 'wallet',
    there = all ? '' : 'in Spending, ';
  if (beside)
    return {
      sum: null,
      words: 'Not counted',
      under: [all ? 'Your wallet isn’t part of your copied account' : 'Spending isn’t part of your copied account'],
    };
  if (inHand === null)
    return {
      sum: null,
      words: 'Can’t be read',
      under: [all ? 'What you can spend isn’t there right now' : 'Free Spending isn’t there right now'],
    };
  if (inHand === undefined && !bills?.some((b) => b.stage === 'waiting'))
    return { sum: null, words: 'Nothing yet', under: ['Your Spending is still empty'] };
  const free = inHand ?? '0',
    // What Money says can go now, where that is less than what is left: the same dollars may never read as more to spend here than there.
    within = (left: Dec, says: string): Told['under'] =>
      all && goes && cmp(goes.now, left) < 0
        ? [`${says}. ${goes.by === 'limit' ? 'Now, within your 24-hour limit: ' : 'Now, with payments stopped: '}`, { of: goes.now }]
        : [says];
  if (!bills)
    return {
      sum: free,
      words: '',
      under:
        all && stopped
          ? [STOPPED]
          : within(free, all ? 'to spend, without knowing your bills' : 'Free in Spending, without knowing your bills'),
    };
  const waits = bills.filter((b) => b.stage === 'waiting'),
    asked = bills.filter((b) => b.stage === 'checking'),
    need = total(waits),
    after = sub(free, need);
  if (cmp(after, '0') < 0) {
    const gap = sub(need, free),
      then = fromPayday ? sub(fromPayday, gap) : null,
      who = named(waits),
      // What lies in trading isn't in it, and is said so: beside an order stands what is missing with that taken out too.
      outside = all ? 'outside trading, ' : '';
    if (then !== null && cmp(then, '0') >= 0)
      return { sum: then, words: '', covers: who, under: [`${yes(halted)}. That covers ${who} too`] };
    const lacks = { name: 'Still missing', missing: true as const, words: '' };
    if (then !== null) return { ...lacks, sum: sub(gap, fromPayday!), under: [`${outside}for ${who}, even with this week’s payday`] };
    if (fromPayday === null) return { ...lacks, sum: gap, under: [`${outside}for ${who}, before this week’s payday`] };
    return {
      ...lacks,
      sum: gap,
      under: isZero(enRoute) ? [`${outside || there}for ${who}`] : [`${outside || there}for ${who}. `, { of: enRoute }, ' is on its way'],
    };
  }
  if (asked.length)
    return { sum: after, words: '', under: [`${there}while ${named(asked)} ${asked.length === 1 ? 'is' : 'are'} being checked`] };
  // "To spend" is what nobody can do with it during a freeze.
  if (halted)
    return {
      sum: after,
      words: '',
      under: [
        all
          ? `${isZero(need) ? '' : `after ${named(waits)}. `}Frozen until you unfreeze your account`
          : `in Spending${isZero(need) ? '' : `, without ${named(waits)}`}. Frozen until you open your account`,
      ],
    };
  if (stopped && all) return { sum: after, words: '', under: [STOPPED] };
  return {
    sum: after,
    words: '',
    under: within(
      after,
      !isZero(need)
        ? all
          ? `to spend, after ${named(waits)}`
          : `to spend, once ${named(waits)} ${waits.length === 1 ? 'is' : 'are'} set aside`
        : bills.some((b) => b.stage === 'reserved')
          ? 'to spend, your bills are already out of it'
          : all
            ? 'to spend'
            : 'free in Spending',
    ),
  };
}
