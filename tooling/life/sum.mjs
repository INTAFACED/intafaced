// Asks each keeper of a person's money for the sum in adds.mjs.
import { adds, line } from './adds.mjs';
import { cardFirm, cents, exchange, inPool, onChain, rows, tool, transferBank, transfers } from './world.mjs';

const EVER = { since: '2020-01-01T00:00:00.000Z' };

/** What is known of the outside before the first step: what they began with, and which addresses are their own. */
export async function start(p) {
  const { equity } = await exchange(p.address, '/account-summary');
  const { address: route } = (await p.read('payYourself.summary')).payIn;
  return { me: p.address, id: p.id, begun: cents(equity), route: route.toLowerCase(), cards: [], exchange: null, payer: null };
}

export async function sum(p, life) {
  const { me, id, route } = life;
  const [summary, fills, funding, departures, wallet, mine, routed, standing, firm, landlord, savings, book] = await Promise.all([
    exchange(me, '/account-summary'),
    exchange(me, '/fills', EVER),
    exchange(me, '/funding-payments', EVER),
    exchange(me, '/departures'),
    onChain(me),
    transfers(me),
    transfers(route),
    tool('/standing', { owner: id }),
    cardFirm(),
    transferBank(),
    life.savings ? inPool(life.savings, me) : 0n,
    rows(
      (sql) => sql`select seq::int, kind, from_user, from_space, to_user, to_space, amount::text, key from bank.partner_moves order by seq`,
    ),
  ]);
  if (standing.status !== 200 || standing.body.free === undefined)
    throw new Error(`the partner doesn't say what is in Spending: ${standing.text.slice(0, 200)}`);
  // Who the exchange and the partner are on this network is known from the first payment each of them calls its own.
  const net = [...mine, ...routed];
  const senderOf = (tx) => net.find((x) => tx && x.tx === tx.toLowerCase())?.from ?? null;
  for (const { nonce } of departures)
    if (nonce && !life.exchange) life.exchange = senderOf((await exchange(me, '/withdrawal', { nonce }))?.txHash);
  if (!life.payer && book.some((m) => m.from_user === id && m.to_user === 'partner:chain-out'))
    for (const { deliveryTx } of await p.read('ownMoves.list', { limit: 100 })) life.payer ??= senderOf(deliveryTx);
  return adds(
    {
      summary,
      fills,
      funding,
      departures,
      wallet,
      mine,
      routed,
      standing: standing.body,
      firm,
      landlord: landlord.transfers ?? [],
      savings,
      book,
    },
    life,
  );
}
export { line };
