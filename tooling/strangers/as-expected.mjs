// For a walk that says what has to have happened: asked at the practice exchange itself, every amount to its last digit.
import { formatMoneyUnits as say, parseMoneyUnits } from './money-units.mjs';

const units = (raw) => parseMoneyUnits(String(raw ?? '0')) ?? 0n;
const sum = (rows, of) => rows.reduce((all, one) => all + units(of(one)), 0n);
export const usdcOf = (balances) => balances?.find((b) => String(b?.asset ?? '').startsWith('USDC'))?.total ?? null;

/** `ask(what, more)` gives the exchange's own list for this one account. `start` is what it held before the first press. */
export async function asExpected(ask, want, start) {
  const [balances, positions, open, history, fills, gone] = await Promise.all([
    ask('/balances'),
    ask('/positions'),
    ask('/open-orders'),
    ask('/order-history'),
    ask('/fills', { since: '1970-01-01T00:00:00.000Z' }),
    ask('/departures'),
  ]);
  const rows = [];
  const is = (what, yes, more) => rows.push(`${yes ? 'ok  ' : 'FAIL'} ${what} (${more})`);
  const orders = history.map((h) => h.order);
  const entries = orders.filter((o) => !o.trigger && !o.reduceOnly);
  const stops = orders.filter((o) => o.trigger?.role === 'stop_loss');
  const other = want.side === 'sell' ? 'buy' : 'sell';
  const into = sum(
    fills.filter((f) => f.side === want.side),
    (f) => f.amount,
  );
  const out = sum(
    fills.filter((f) => f.side === other),
    (f) => f.amount,
  );
  const entry = entries[0];
  const loses = (stop) => {
    const by = units(stop.trigger.price) - units(entry?.averagePrice);
    return want.side === 'sell' ? by > 0n : by < 0n;
  };

  is(
    `one entry, ${want.side} ${want.symbol}`,
    entries.length === 1 && entry.symbol === want.symbol && entry.side === want.side && units(entry.filled) > 0n,
    entries.map((o) => `${o.side} ${o.filled} ${o.symbol} at ${o.averagePrice}, ${o.status}`).join('; ') || 'none',
  );
  is(
    'its stop, on the side where the trade loses',
    stops.length > 0 && stops.every((o) => o.symbol === want.symbol && o.side === other && loses(o)),
    stops.map((o) => `${o.side} ${o.amount} ${o.symbol} at ${o.trigger.price}, ${o.status}`).join('; ') || 'none',
  );
  is(
    'closed whole, and nothing else traded',
    into > 0n && into === out && fills.every((f) => f.symbol === want.symbol),
    fills.map((f) => `${f.side} ${f.amount} at ${f.price}`).join('; ') || 'none',
  );
  is('no position and no open order', positions.length === 0 && open.length === 0, `${positions.length} and ${open.length}`);

  const left = sum(gone, (d) => d.amount) + sum(gone, (d) => d.accountFee);
  is(
    `one withdrawal of $${want.withdraw}`,
    gone.length === 1 && left === units(want.withdraw),
    gone.map((d) => `${d.kind} ${d.amount} ${d.asset}, fee ${d.accountFee ?? 'not apart'}`).join('; ') || 'none',
  );

  const won = sum(fills, (f) => f.realisedPnl);
  const fees = sum(fills, (f) => f.venueFee) + sum(fills, (f) => f.builderFee);
  const should = units(start) + won - fees - left;
  const has = units(usdcOf(balances));
  is(
    'the balance is exact',
    start !== null && should === has,
    `${start} before, trade ${say(won)}, fees ${say(fees)}, withdrawn ${say(left)}: ${say(should)}; the exchange holds ${say(has)}`,
  );
  return rows;
}
