/** Explain one payday with the same settled transfers and purchases that open from Activity. Nothing is saved. */
import { noBetter } from '../../../base/cents.ts';
import { add, cmp, isDec, min, sub } from '../../../base/dec.ts';
import type { Dec } from '../../../plug.ts';
import type { Line, Move, Place, Sums } from '../../../plug/money.ts';
import type { PaydayPlan } from '../../../plug/payday.ts';
import type { SpendNow } from '../../../plug/spend.ts';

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
export type Into = 'spending' | 'wallet';
export type Story = { into: Into; deposit: string; payday: Dec; free: Dec; lines: Entry[]; held: Entry[] };

/** The dollars a payday went to. `address`: of the own wallet, which only its own payday reaches. */
export type Pocket = Pick<Place, 'value' | 'read' | 'mayLeave'> & { address?: string | null };
/**
 * The dollars in the own wallet, in whole cents. Null: some of them wait, are signed away or lie where no payment takes them, or something moved them that
 * isn't in the list of moves, such as an exchange for a coin or a network's fee. Then nobody can tell which dollar paid what.
 */
export function walletPocket(
  place: Pick<Place, 'read' | 'address'> | undefined,
  now: SpendNow | null,
  since: { lines: readonly Pick<Line, 'asset' | 'where' | 'state' | 'move'>[]; more: boolean; coming?: readonly string[] },
): Pocket | null {
  const has = now?.parts.find((one) => one.pocket === 'wallet')?.amount ?? null;
  if (!place || !now || has === null || now.brought || now.noFee || now.promised || now.elsewhere || cmp(now.stillComing, '0') !== 0)
    return null;
  if (since.more || since.coming?.length) return null;
  if (since.lines.some((one) => one.where === 'wallet' && one.asset === 'USDC' && one.state !== 'failed' && one.move === undefined))
    return null;
  return { read: place.read, value: has, mayLeave: has, address: place.address };
}

function depositFor(sent: Sent, moves: readonly Move[], plan: PaydayPlan, id: string, pocket: Pocket) {
  const matches = moves.filter((m) => m.id === id);
  const one = matches[0];
  if (
    matches.length !== 1 ||
    !one ||
    one.asset !== 'USDC' ||
    one.from.where !== 'trading' ||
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
  // The wallet's own list saw it arrive, and the exchange let it go to nobody but its owner.
  if (one.to.where === 'wallet') {
    const own = !!pocket.address && pocket.address.toLowerCase() === sent.owner?.toLowerCase();
    return own && one.endedAt !== null ? { into: 'wallet' as const, id: one.id, at: one.endedAt, amount: one.arrives } : null;
  }
  if (one.to.where !== 'spending' || !one.proof) return null;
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
  return { into: 'spending' as const, id: one.id, at, amount: one.arrives };
}

function entry(m: Move, part: Dec): Entry {
  const title = m.to.where === 'outside' || m.to.where === 'somebody' ? m.to.name?.trim() : null;
  if (m.paid) return { id: m.id, kind: m.paid === 'name' ? 'transfer' : m.paid, part, amount: m.amount, title: title || 'Payment' };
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
  spending: Pocket,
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
  const pay = depositFor(week.sent, moves, plan, resolvedId ?? week.lookup, spending);
  if (!pay || pay.at < week.to || pay.at >= week.to + WEEK || !cents(pay.amount)) return null;
  const ids = new Set<string>();
  const debits: Move[] = [];
  const held: Entry[] = [];
  let older = sub(spending.value, pay.amount);
  for (const m of moves) {
    const incoming = m.to.where === pay.into;
    if (m.id === pay.id || (!incoming && m.from.where !== pay.into)) continue;
    // Another coin in the wallet is no dollar that came or went.
    if (pay.into === 'wallet' && m.asset !== 'USDC' && m.also?.asset !== 'USDC') continue;
    // What a partner pays with left the wallet, however far that payment is. Once it is back, it came in as a move of its own.
    if (!m.partner && (m.state === 'came back' || m.state === 'stopped' || m.returned)) continue;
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
      // The network took dollars too, or nobody knows yet what it took.
      (pay.into === 'wallet' && (m.left !== undefined || m.atMost || !valid(m.fee))) ||
      !cents(m.amount)
    )
      return null;
    ids.add(m.id);
    if (m.state === 'moving' && m.id.startsWith('spent:') && valid(m.waits) && cmp(m.waits, m.amount) === 0) {
      held.push(entry(m, m.amount));
      continue;
    }
    // A partly returned purchase can still include a hold in its amount.
    if ((m.state !== 'arrived' && !m.partner) || m.waits !== undefined) return null;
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
    if (pay.into === 'wallet' ? !m.paid : !m.id.startsWith('spent:') || m.to.where !== 'outside') return null;
    lines.push(entry(m, part));
  }
  // The open receipt must add up. When balances and holds refresh at different times, wait.
  const accounted = held.reduce((sum, h) => add(sum, h.part), spending.mayLeave);
  if (!lines.length || cmp(left, spending.value) !== 0 || cmp(left, accounted) !== 0) return null;
  return { into: pay.into, deposit: pay.id, payday: pay.amount, free: spending.mayLeave, lines, held };
}
