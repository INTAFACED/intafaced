// The one sum over a person's whole life with money. Every line comes from whoever keeps that money: the exchange, the network, the partner's
// own book, the card firm, the landlord's bank. What our app says of it is compared afterwards and never put into the sum.
import { cardFirm, cents, exchange, onChain, rows, said, tool, transferBank, transfers } from './world.mjs';

const EVER = { since: '2020-01-01T00:00:00.000Z' };
const all = (list, one) => list.reduce((n, x) => n + one(x), 0n);
const got = (list, to) => all(list, (x) => (x.to === to ? x.amount : 0n));

/** What is known of the outside before the first step: who gave the start money, and which addresses are the person's own. */
export async function start(p) {
  const { equity } = await exchange(p.address, '/account-summary');
  const { address: route } = (await p.read('payYourself.summary')).payIn;
  return { begun: cents(equity), route: route.toLowerCase(), cards: [] };
}

export async function sum(p, life) {
  const me = p.address;
  const [summary, fills, funding, departures, arrivals, wallet, mine, routed, standing, firm, landlord, book] = await Promise.all([
    exchange(me, '/account-summary'),
    exchange(me, '/fills', EVER),
    exchange(me, '/funding-payments', EVER),
    exchange(me, '/departures'),
    exchange(me, '/arrivals'),
    onChain(me),
    transfers(me),
    transfers(life.route),
    tool('/standing', { owner: p.id }),
    cardFirm(),
    transferBank(),
    rows(
      (sql) =>
        sql`select seq::int, kind, from_user, from_space, to_user, to_space, amount::text, detail, key from bank.partner_moves order by seq`,
    ),
  ]);
  if (standing.status !== 200) throw new Error(`the partner doesn't say what is in Spending: ${standing.text.slice(0, 200)}`);
  const s = standing.body;
  const partner = book.filter((m) => m.from_user === p.id || m.to_user === p.id);
  const ours = new Set(life.cards);

  // trading: what the exchange has of them, and what it says they won or lost
  const won =
    all(fills, (f) => cents(f.realisedPnl ?? '0') - cents(f.venueFee ?? '0') - cents(f.builderFee ?? '0')) +
    all(funding, (f) => cents(f.amount));
  const left = departures;
  // Whoever sent the first withdrawal it calls done is the exchange on this network.
  for (const { nonce } of left)
    if (nonce && !life.exchange) {
      const { txHash } = (await exchange(me, '/withdrawal', { nonce })) ?? {};
      const it = txHash && [...mine, ...routed].find((x) => x.tx === txHash.toLowerCase());
      if (it) life.exchange = it.from;
    }
  const landed = all([...mine, ...routed], (x) =>
    life.exchange && x.from === life.exchange && [me, life.route].includes(x.to) ? x.amount : 0n,
  );
  const flying = all(left, (d) => cents(d.amount)) - landed;
  const came = all(arrivals, (a) => cents(a.amount));

  // What the partner took out for the wallet, and what of it the network already has there. Its sender is known from the first one the bank names.
  const taken = all(partner, (x) => (x.from_user === p.id && x.to_user === 'partner:chain-out' ? cents(x.amount) : 0n));
  if (taken && !life.payer)
    for (const { deliveryTx } of await p.read('ownMoves.list', { limit: 100 })) {
      const it = mine.find((x) => x.to === me && x.tx === deliveryTx?.toLowerCase());
      if (it) life.payer = it.from;
    }
  const home = all(mine, (x) => (life.payer && x.to === me && x.from === life.payer ? x.amount : 0n));

  // the network: what of the wallet's went to Spending, to trading, to somebody else, and what somebody else paid in
  const bridge = life.bridge;
  const out = all(mine, (x) => (x.from === me && x.to !== life.route && x.to !== bridge ? x.amount : 0n));
  const toBridge = all(mine, (x) => (x.from === me && x.to === bridge ? x.amount : 0n));
  const paidIn = all(mine, (x) => (x.to === me && x.from !== life.exchange && x.from !== life.payer ? x.amount : 0n));

  // the partner: what it says it holds, and what came in there from the network
  const credited = all(partner, (m) => (m.kind === 'pay_in' && m.to_user === p.id ? cents(m.amount) : 0n));
  const gifts = all(partner, (m) => (m.kind === 'fund' && m.to_user === p.id ? cents(m.amount) : 0n));
  const spending = cents(s.free) + cents(s.beside);

  // the firms outside
  const cards = all(firm, (e) =>
    !ours.has(e.card)
      ? 0n
      : e.is === 'cleared'
        ? BigInt(e.minor) * 10_000n
        : ['refund', 'won'].includes(e.is)
          ? -BigInt(e.minor) * 10_000n
          : 0n,
  );
  const rent = all(landlord.transfers ?? [], (x) =>
    ['returned', 'stopped', 'missing', 'conflict'].includes(x.state) ? 0n : (BigInt(x.debit) + BigInt(x.fee)) * 10_000n,
  );
  const parts = {
    trading: cents(summary.equity),
    wallet,
    'on its way': flying + (got(routed, life.route) - credited) + (toBridge - came) + (taken - home),
    'Spending, free': cents(s.free),
    'Spending, set aside': cents(s.beside),
    'paid from the wallet': out,
    'paid by card': cards,
    'paid by the bank': rent,
    'fees of a move': all(left, (d) => cents(d.accountFee ?? '0')),
    ...(life.bills && { 'paid as a dated bill': life.bills(partner) }),
  };
  const came_in = { 'at the start': life.begun, won, 'paid to them': paidIn, gifts };
  const total = (o) => Object.values(o).reduce((a, b) => a + b, 0n);
  return { off: total(parts) - total(came_in), parts, came_in, spending, book: partner };
}
export const line = ({ off, parts, came_in }) =>
  `${off === 0n ? 'ADDS UP' : `OFF BY ${said(off)}`} | ${Object.entries(parts)
    .filter(([, n]) => n)
    .map(([k, n]) => `${k} ${said(n)}`)
    .join(' + ')} = ${Object.entries(came_in)
    .filter(([, n]) => n)
    .map(([k, n]) => `${k} ${said(n)}`)
    .join(' + ')}`;
