// The one sum over a person's whole life with money. Every figure comes from whoever keeps that money: the exchange, the network, the partner's own
// book, the card firm, the landlord's bank. What our app says of it is compared afterwards and never put into the sum.

/** Dollars in millionths, whole numbers only. Anything finer is a finding by itself. */
export const cents = (text) => {
  const m = /^(-?)(\d+)(?:\.(\d+))?$/.exec(String(text).trim());
  if (!m) throw new Error(`"${text}" is no amount`);
  const [, minus, whole, part = ''] = m;
  if (/[1-9]/.test(part.slice(6))) throw new Error(`${text} is finer than a millionth of a dollar`);
  const n = BigInt(whole) * 1_000_000n + BigInt(part.slice(0, 6).padEnd(6, '0'));
  return minus ? -n : n;
};
export const said = (n) => {
  const [minus, a] = n < 0n ? ['-', -n] : ['', n];
  return `${minus}${a / 1_000_000n}.${String(a % 1_000_000n).padStart(6, '0')}`.replace(/0{1,4}$/, '');
};
const all = (list, one) => list.reduce((n, x) => n + one(x), 0n);
/** What a payday offers: their share of what was won, with the dollar that the way out costs, in whole cents and never more than that. */
export const paydayOf = (won, percent) => {
  const exact = (cents(won) * BigInt(percent)) / 100n + 1_000_000n;
  return exact - (exact % 10_000n);
};
const some = (list, is, one = (x) => x.amount) => all(list, (x) => (is(x) ? one(x) : 0n));
const money = (m) => cents(m.amount);
/** What another bank sent never was on the network. */
const byBank = (m) => m.key?.startsWith('incoming:') === true;
const firmCents = (n) => BigInt(n) * 10_000n;

/** An approved hold uses the day before anything is paid. Only its uncollected part still counts beside the purchases. */
function cardHolds(events) {
  const held = new Map();
  for (const e of events) {
    if (e.is === 'ask' && e.result?.approved) held.set(e.id, firmCents(e.minor));
    if ((e.is === 'cleared' || e.is === 'released') && held.has(e.ask)) {
      const rest = held.get(e.ask) - firmCents(e.minor);
      if (rest <= 0n || (e.is === 'cleared' && e.last)) held.delete(e.ask);
      else held.set(e.ask, rest);
    }
  }
  return all([...held.values()], (n) => n);
}

/**
 * `out` is what each keeper answered, `life` what is known of the person: which addresses are whose, which cards are theirs, what they began with.
 * `on its way`: it left one keeper and isn't at the next. It can be nothing but what one of them wrote down and the other hasn't yet.
 */
export function adds(out, life) {
  const { me, id, route, exchange, payer } = life;
  // Our contract and the pool. A dollar that goes there or comes from there only changes its place.
  const pool = life.savings ?? [];
  const net = [...new Map([...out.mine, ...out.routed].map((x) => [`${x.tx}:${x.log}`, x])).values()];
  const book = out.book.filter((m) => m.from_user === id || m.to_user === id);
  const cards = out.firm.filter((e) => life.cards.includes(e.card));
  const won =
    all(out.fills, (f) => cents(f.realisedPnl ?? '0') - cents(f.venueFee ?? '0') - cents(f.builderFee ?? '0')) +
    all(out.funding, (f) => cents(f.amount));
  // Trading to the network, the network to Spending, and Spending back to the wallet.
  const flying = all(out.departures, money) - some(net, (x) => exchange && x.from === exchange && [me, route].includes(x.to));
  const landing = some(net, (x) => x.to === route) - some(book, (m) => m.kind === 'pay_in' && m.to_user === id && !byBank(m), money);
  const homing =
    some(book, (m) => m.from_user === id && m.to_user === 'partner:chain-out', money) -
    some(net, (x) => payer && x.from === payer && x.to === me);
  const parts = {
    trading: cents(out.summary.equity),
    wallet: out.wallet,
    'on its way': flying + landing + homing,
    'Spending, free': cents(out.standing.free),
    'Spending, set aside': cents(out.standing.beside),
    savings: out.savings ?? 0n,
    'paid from the wallet': some(net, (x) => x.from === me && x.to !== route && !pool.includes(x.to)),
    'paid by card': all(cards, (e) => {
      return e.is === 'cleared' ? firmCents(e.minor) : ['refund', 'won'].includes(e.is) ? -firmCents(e.minor) : 0n;
    }),
    'paid by the bank': some(
      out.landlord,
      (x) => !['returned', 'stopped', 'missing', 'conflict'].includes(x.state),
      (x) => firmCents(x.debit) + firmCents(x.fee),
    ),
    'fees of a move': all(out.departures, (d) => cents(d.accountFee ?? '0')),
  };
  // What savings earned nobody can say but the pool itself, so what is there may be more than what went in by a little and no more: `earns` says how much.
  // What is above or below it is a dollar that somebody made up or lost.
  const grew =
    parts.savings + some(net, (x) => x.to === me && pool.includes(x.from)) - some(net, (x) => x.from === me && pool.includes(x.to));
  const { least = -20n, most = 10_000n } = life.earns ?? {};
  const came_in = {
    'at the start': life.begun,
    won,
    earned: grew < least ? 0n : grew > most ? most : grew,
    'paid to them': some(net, (x) => x.to === me && x.from !== exchange && x.from !== payer && !pool.includes(x.from)),
    // Whoever sent it by bank knows what they sent.
    'paid into their account': life.banked ?? 0n,
    gifts: some(book, (m) => m.kind === 'fund' && m.to_user === id, money),
  };
  const went = net.filter((x) => x.from === me);
  const left = went.map((x) => ({ ...x, home: x.to === route || pool.includes(x.to) }));
  const total = (o) => Object.values(o).reduce((a, b) => a + b, 0n);
  return {
    off: total(parts) - total(came_in),
    parts,
    came_in,
    spending: parts['Spending, free'] + parts['Spending, set aside'],
    spendingToday: parts['paid by card'] + cardHolds(cards) + parts['paid by the bank'],
    book,
    left,
  };
}
/** What Activity's list can't explain of Spending, in millionths, 0 is right. `free`: what left, came in by bank or waits has to account for every dollar that
 * isn't free there any more, and no move between their own places does. `aside`: what waits in the list is what the bank has set aside. */
export const unexplained = (rows, { book, parts }, id) => {
  const own = book.filter((m) => m.from_user === id || m.to_user === id);
  const moved =
    some(own, (m) => m.to_user === id && (m.kind === 'fund' || (m.kind === 'pay_in' && !byBank(m))), money) -
    some(own, (m) => m.from_user === id && m.to_user === 'partner:chain-out', money);
  const waits = all(rows, (r) => firmCents(r.waits));
  return {
    free: moved - all(rows, (r) => firmCents(r.gone)) - waits - parts['Spending, free'],
    aside: parts['Spending, set aside'] - waits,
  };
};
/**
 * What the money service doesn't know as the network does, in words, empty when it does: every payment that left the wallet has one receipt with its amount,
 * no receipt names one that never left, and what counts against the day is what was agreed to, each payment once. What only goes `home`, to their own savings
 * or Spending, may have a receipt and never counts. The day is shared with what the card firm and bank say went or is held.
 */
export const unpromised = (receipts, ward, left, spendingToday) => {
  const wrong = [];
  const at = (id) => id.split(':').slice(1).join(':').toLowerCase();
  const facts = receipts.filter((r) => r.fact);
  for (const x of left) {
    const its = facts.filter((r) => at(r.fact.id) === `${x.tx}:${x.log}`);
    if (x.home && !its.length) continue;
    if (its.length !== 1) wrong.push(`${said(x.amount)} left the wallet and has ${its.length || 'no'} receipt${its.length > 1 ? 's' : ''}`);
    else if (cents(its[0].fact.amount) !== x.amount)
      wrong.push(`${said(x.amount)} left the wallet, and its receipt says ${its[0].fact.amount}`);
  }
  for (const r of facts)
    if (!left.some((x) => at(r.fact.id) === `${x.tx}:${x.log}`))
      wrong.push(`a receipt over ${r.fact.amount} names a transfer that never left the wallet`);
  const goesHome = (r) => r.room === 'savings' || (r.fact && left.some((x) => x.home && at(r.fact.id) === `${x.tx}:${x.log}`));
  const wallet = all(
    receipts.filter((r) => r.state !== 'released' && !r.isRefund && !goesHome(r)),
    (r) => cents(r.fact?.amount ?? r.amount),
  );
  const agreed = wallet + spendingToday;
  if (cents(ward.used) !== agreed) wrong.push(`${ward.used} counts against the day, and ${said(agreed)} was agreed to`);
  return wrong;
};
const plus = (o) =>
  Object.entries(o)
    .filter(([, n]) => n)
    .map(([k, n]) => `${k} ${said(n)}`)
    .join(' + ');
export const line = ({ off, parts, came_in }) => `${off === 0n ? 'ADDS UP' : `OFF BY ${said(off)}`} | ${plus(parts)} = ${plus(came_in)}`;
