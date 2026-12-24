import { sumOf } from '../../apps/customer/src/next/ui/columns/deal-words.ts';
import { readFillPages } from '../../packages/venue-contracts/src/fills-pages.ts';
import { encodeVenueWire, decodeVenueWire } from '../../packages/venue-contracts/src/user-venue-wire.ts';
// Two independent reads. The journal is read-only throughout, including across service restarts.
import { DatabaseSync } from 'node:sqlite';
import { sum, fmt } from './book.mjs';
import { walked } from '../../apps/customer/src/next/live/trades-of.ts';
import { dealOf } from '../../apps/customer/src/next/live/deal/tell.ts';
import { recordsOf } from '../../apps/customer/src/next/live/orders/record.ts';
import { soFar } from '../../apps/customer/src/next/live/orders/so-far.ts';
import { guardsOf, metFirst } from '../../apps/customer/src/next/live/orders/guards.ts';
import { movedOf } from '../../apps/customer/src/next/live/money/moved.ts';
import { rowsOf, activityOf } from '../../apps/customer/src/next/live/money/activity.ts';
import { boughtOf } from '../../apps/customer/src/next/live/money/coins.ts';

const parse = (r) => JSON.parse(r.body, (_, v) => (v?.$n !== undefined ? BigInt(v.$n) : (v?.$d ?? v)));
export function ledger(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  const query = (sql) => db.prepare(sql);
  const filled = query('SELECT body FROM fills WHERE account=? ORDER BY seq');
  const paid = query('SELECT body FROM fundings WHERE account=? ORDER BY at');
  const received = query('SELECT body FROM arrivals WHERE account=?');
  const taken = query('SELECT body FROM withdrawals WHERE account=?');
  const orders = query('SELECT cloid,live,body FROM orders WHERE account=?');
  const actions = query('SELECT count(*) AS n FROM actions WHERE account=?');
  return {
    close: () => db.close(),
    read(no, start) {
      const list = orders.all(no);
      return {
        start,
        actions: actions.get(no).n,
        fills: filled.all(no).map(parse),
        funding: paid.all(no).map(parse),
        transfers:
          sum(received.all(no).map(parse), (x) => x.amount) - sum(taken.all(no).map(parse), (x) => (x.status === 'failed' ? 0n : x.amount)),
        live: list
          .filter((x) => x.live)
          .map(parse)
          .map((x) => ({ ...x.order, waitsForEntry: x.parent?.live })),
        ids: list.map((x) => x.cloid),
      };
    },
  };
}
const strings = (value) => JSON.parse(JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? fmt(v) : v)));
const asOf = new Date(0);
export async function shown(w, who) {
  const v = w.venue,
    a = who.account;
  const balances = (await v.balances(a)).value;
  const equity = (await v.accountSummary(a)).value.equity;
  const positions = (await v.positions(a)).value;
  const page = await v.fills(a, asOf);
  const adapted = await readFillPages(page.venueId, async () => decodeVenueWire(encodeVenueWire(page)), asOf);
  const fills = strings(adapted.value);
  const funding = strings((await v.fundingPayments(a, asOf)).value);
  const orders = strings((await v.openOrders(a)).value);
  const historyIds = (await v.orderHistory(a)).value.map((x) => x.order.venueClientOrderId ?? x.order.venueOrderId);
  const { ended, running } = walked(fills, funding);
  const trades = ended.map((e) => e.trade);
  const receipts = recordsOf(
    fills,
    [],
    (m, t, id) => trades.find((x) => x.market === m && x.closedAt === t && x.closingFillId === id)?.result ?? null,
  );
  const deals = {},
    totals = {},
    bare = {},
    sums = {};
  for (const p of strings(positions)) {
    const market = p.symbol;
    const it = running.find((x) => x.market === market);
    deals[market] = dealOf(
      {
        market,
        runs: it ? [{ it, end: null }] : [],
        signed: [],
        listed: [],
        holds: [],
        told: [],
        now: w.now,
        position: { entry: p.entryPrice },
      },
      null,
    );
    if (deals[market]) totals[market] = sumOf(deals[market], p.unrealisedPnl).at(-1);
    sums[market] = soFar(p, fills, funding);
    const stops = guardsOf(p, orders).filter((g) => g.kind === 'stop' && g.state === 'armed');
    bare[market] = metFirst(
      p,
      stops.map((g) => ({ remaining: g.covers, trigger: { price: g.trigger } })),
      'stop',
      null,
    ).bare;
  }
  const moves = movedOf({
    fills,
    funding,
    arrivals: [],
    landings: [],
    left: [],
    departed: [],
    apart: [],
    passed: [],
    own: [],
    address: a.owner,
    door: null,
  });
  const rows = rowsOf(moves, () => null, trades, new Map(fills.map((f) => [f.fillId, f.venueClientOrderId])));
  const activity = activityOf(rows, {}, 2000, [], w.now);
  const unknown = boughtOf({ asset: 'BTC', where: 'trading', amount: '1', value: null }, moves);
  return {
    balances,
    positions,
    equity,
    liveIds: orders.map((o) => o.venueClientOrderId),
    historyIds,
    fillIds: fills.map((x) => x.fillId),
    ended: trades,
    running,
    deals,
    totals,
    soFar: sums,
    bare,
    receipts,
    sums: activity.sums,
    links: new Map(rows.map((row) => [row.id, row.trade])),
    unknown,
  };
}
