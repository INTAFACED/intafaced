/** Explain one payday with the same settled transfers and purchases that open from Activity. Nothing is saved. */
import { noBetter } from '../../../base/cents.ts';
import { add, cmp, isDec, min, sub } from '../../../base/dec.ts';
import type { Dec } from '../../../plug.ts';
import type { Move, Place, Sums } from '../../../plug/money.ts';
import type { PaydayPlan } from '../../../plug/payday.ts';

const WEEK = 7 * 86400000;
const valid = (n: string | null | undefined): n is string => !!n && isDec(n) && cmp(n, '0') >= 0;
const cents = (n: string) => valid(n) && cmp(n, noBetter(n)) === 0;
type Sent = PaydayPlan['moves'][number];
export function lastFriday(plan: PaydayPlan) {
  if (!plan.weekly || plan.paydayUnread) return null;
  // The summary is newest first. Never fall back to an older, more flattering week.
  const sent = plan.moves.find((m) => m.source === 'rule');
  if (!sent?.venueNonce || sent.status !== 'sent' || !sent.owner || !sent.moveKey.startsWith('pay-yourself:rule:')) return null;
  const to = Date.parse(sent.windowTo ?? '');
  const from = Math.max(to - WEEK, Date.parse(sent.windowFrom ?? ''));
  if (!(from < to) || new Date(to).getUTCDay() !== 5) return null;
  return { sent, from, to, lookup: 'withdrawal:' + sent.venueNonce };
}

export type Entry = { id: string; title: string; part: Dec; amount: Dec; kind: 'rent' | 'bill' | 'card' | 'transfer' };
export type Story = { deposit: string; payday: Dec; free: Dec; lines: Entry[]; held: Entry[] };

function depositFor(sent: Sent, moves: readonly Move[], plan: PaydayPlan, id: string) {
  const matches = moves.filter((m) => m.id === id);
  const one = matches[0];
  if (
    matches.length !== 1 ||
    !one?.proof ||
    one.asset !== 'USDC' ||
    one.from.where !== 'trading' ||
    one.to.where !== 'spending' ||
    one.state !== 'arrived' ||
    one.unread ||
    one.elsewhere ||
    !valid(one.arrives) ||
    !valid(one.fee) ||
    !valid(sent.amount) ||
    !valid(one.amount) ||
    cmp(one.amount, sent.amount) !== 0 ||
    cmp(add(one.arrives, one.fee), sent.amount) !== 0
  )
    return null;
  const hash = one.proof.value.toLowerCase();
  const credits = plan.credits?.filter((c) => c.txHash.toLowerCase() === hash);
  const credit = credits?.[0];
  if (
    !hash ||
    credits?.length !== 1 ||
    !credit ||
    credit.held ||
    credit.status !== 'available' ||
    !valid(credit.amount) ||
    cmp(credit.amount, one.arrives) !== 0
  )
    return null;
  const at = Date.parse(credit.availableAt ?? '');
  if (!Number.isFinite(at) || at < one.startedAt) return null;
  return { id: one.id, at, amount: one.arrives };
}

function entry(m: Move, part: Dec): Entry {
  const title = m.to.where === 'outside' ? m.to.name?.trim() : null;
  const bill = m.id.startsWith('spent:bill:');
  const kind = m.id.startsWith('spent:card:')
    ? 'card'
    : bill && title?.toLowerCase() === 'rent' && !m.proof
      ? 'rent'
      : bill
        ? 'bill'
        : 'transfer';
  return { id: m.id, kind, part, amount: m.amount, title: title || (kind === 'card' ? 'Card purchase' : 'Payment') };
}

/** Reverse posted changes out of today's total, including anything still reserved, to find the older
 * dollars ahead of Friday in the queue. Only the net capture survives a refund. Transfers out consume
 * their place in the queue too, but never count as purchases. With another inflow, leave the story out entirely. */
export function paidFor(
  plan: PaydayPlan,
  moves: readonly Move[],
  spending: Pick<Place, 'value' | 'read' | 'mayLeave'>,
  sums: Pick<Sums, 'earned' | 'missingFees' | 'blind'>,
  resolvedId?: string,
): Story | null {
  const week = lastFriday(plan);
  if (
    !week ||
    spending.read !== 'known' ||
    !cents(spending.value) ||
    !cents(spending.mayLeave) ||
    cmp(spending.mayLeave, spending.value) > 0 ||
    sums.missingFees ||
    sums.blind?.length ||
    !valid(sums.earned) ||
    !valid(week.sent.amount) ||
    cmp(sums.earned, week.sent.amount) < 0
  )
    return null;
  const pay = depositFor(week.sent, moves, plan, resolvedId ?? week.lookup);
  if (!pay || pay.at < week.to || pay.at >= week.to + WEEK || !cents(pay.amount)) return null;
  const ids = new Set<string>();
  const debits: Move[] = [];
  const held: Entry[] = [];
  let older = sub(spending.value, pay.amount);
  for (const m of moves) {
    const incoming = m.to.where === 'spending';
    if (m.id === pay.id || (!incoming && m.from.where !== 'spending')) continue;
    if (m.state === 'came back' || m.state === 'stopped' || m.returned) continue;
    const at = incoming ? m.endedAt : m.startedAt;
    if (at !== null && at < pay.at) continue;
    if (
      incoming ||
      at === null ||
      !Number.isFinite(at) ||
      at === pay.at ||
      at >= week.to + WEEK ||
      ids.has(m.id) ||
      m.asset !== 'USDC' ||
      m.unread ||
      !cents(m.amount)
    )
      return null;
    ids.add(m.id);
    if (m.state === 'moving' && m.id.startsWith('spent:') && valid(m.waits) && cmp(m.waits, m.amount) === 0) {
      held.push(entry(m, m.amount));
      continue;
    }
    // A partly returned purchase can still include a hold in its amount.
    if (m.state !== 'arrived' || m.waits !== undefined) return null;
    older = add(older, m.amount);
    debits.push(m);
  }
  if (cmp(older, '0') < 0) return null;
  const lines: Entry[] = [];
  let left = pay.amount,
    previous = pay.at;
  for (const m of debits.sort((a, b) => a.startedAt - b.startedAt)) {
    if (m.startedAt === previous) return null;
    previous = m.startedAt;
    const first = min(older, m.amount);
    older = sub(older, first);
    const part = min(left, sub(m.amount, first));
    left = sub(left, part);
    if (cmp(part, '0') <= 0) continue;
    if (!m.id.startsWith('spent:') || m.to.where !== 'outside') return null;
    lines.push(entry(m, part));
  }
  // The open receipt must add up. When balances and holds refresh at different times, wait.
  const accounted = held.reduce((sum, h) => add(sum, h.part), spending.mayLeave);
  if (!lines.length || cmp(left, spending.value) !== 0 || cmp(left, accounted) !== 0) return null;
  return { deposit: pay.id, payday: pay.amount, free: spending.mayLeave, lines, held };
}
