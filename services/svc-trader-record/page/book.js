/** What a record's rows come to: the way of the result, and every fee with whom it went to. All of it in whole numbers; only the drawing uses floats. */
import { D } from './money.js';

const DAY = 86_400_000;
export const of = (t) => (t === null || t === undefined ? 0n : D.of(t));
/** A trade of a perp, whose result is in dollars. Coins that were bought or sold have a slash in their market. Where the service can't give the way of the balance, it names no token. */
const isPerp = (r) => r.type === 'trade' && r.side !== null && (r.token === 'USDC' || r.token === null) && !r.market.includes('/');
export const appName = (a) => a.name ?? (a.address === null ? 'app not confirmed' : `${a.address.slice(0, 6)}…${a.address.slice(-4)}`);

export function bookOf(result, rows) {
  const days = new Map(),
    points = [];
  let sum = 0n,
    high = null,
    low = null;
  const dayOf = (r) => {
    const date = r.time.slice(0, 10);
    let d = days.get(date);
    if (!d) days.set(date, (d = { date, made: 0n, venue: 0n, app: 0n, fees: [], trades: 0, moves: 0, rows: [] }));
    return d;
  };
  for (const r of rows) {
    const d = dayOf(r),
      inDollars = r.feeToken === 'USDC',
      venue = inDollars ? of(r.venueFee) : 0n,
      app = inDollars ? of(r.appFee) : 0n;
    d.rows.push(r);
    if (r.type === 'trade' && r.side) d.trades++;
    if (!['trade', 'funding', 'opening'].includes(r.type)) d.moves++;
    if (venue || app) {
      d.venue += venue;
      d.app += app;
      d.fees.push({ venue, app, name: r.app, seq: r.seq });
    }
    if (isPerp(r) || (r.type === 'funding' && r.token === 'USDC')) {
      const made = of(r.result) + of(r.funding) - venue - app;
      d.made += made;
      sum += made;
      const p = { t: Date.parse(r.time), v: sum };
      points.push(p);
      if (!high || sum > high.v) high = p;
      if (!low || sum < low.v) low = p;
    }
    d.after = sum;
  }
  const { totals } = result,
    line = (name) => totals.accounts[0].lines.filter((l) => l.line === name).reduce((n, l) => n + of(l.amount), 0n),
    perpFees = -line('perps_venue_fees') - line('perps_app_fees');
  const paid = [
    { name: 'Hyperliquid', what: 'its own fee', amount: -line('perps_venue_fees') - line('coin_venue_fees') },
    ...result.apps.map((a) => ({
      name: appName(a),
      what: `${a.trades} ${a.trades === 1 ? 'trade' : 'trades'}`,
      amount: of(a.fees),
      app: a,
      open: a.address === null,
    })),
    { name: 'Transfers', what: 'to send it', amount: -line('transfer_fees') },
  ]
    .filter((p) => p.amount !== 0n)
    .sort((a, b) => (b.amount > a.amount ? 1 : -1));
  const together = of(totals.perps.together);
  return {
    days,
    points,
    sum,
    high,
    low,
    paid,
    fees: paid.reduce((n, p) => n + p.amount, 0n),
    together,
    open: of(totals.perps.openResult),
    before: together + perpFees,
    perpFees,
    hasPerps: result.tables.some((t) => t.title.startsWith('Result of perps')),
    from: Date.parse(result.from),
    to: Date.parse(result.to),
    DAY,
  };
}
