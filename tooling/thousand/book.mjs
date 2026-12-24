// TEST only. No production imports. All amounts in 10^-18 units.
export const U = 10n ** 18n;
export const abs = (n) => (n < 0n ? -n : n);
export function num(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value !== 'string' || !/^-?\d+(\.\d{1,18})?$/.test(value)) throw Error('unread amount');
  const [w, d = ''] = value.replace('-', '').split('.');
  return (value.startsWith('-') ? -1n : 1n) * (BigInt(w) * U + BigInt(d.padEnd(18, '0')));
}
export const fmt = (n) =>
  (n < 0n ? '-' : '') + String(abs(n) / U) + ('.' + String(abs(n) % U).padStart(18, '0')).replace(/0+$/, '').replace(/\.$/, '');
const money = (v) => (v < 0n ? -1n : 1n) * ((abs(v) + U / 200n) / (U / 100n));
const min = (a, b) => (a < b ? a : b);
export const sum = (rows, f) => rows.reduce((n, x) => n + f(x), 0n);
const product = (a, b) => (a * b) / U;
// The practice account settles exact value. Each reported fill uses the market step for its displayed basis.
// Check those two independently and keep any cent where the displayed result diverges from the cash.
const basis = (m, cost, size) => {
  const step = m === 'BTC-PERP' ? U / 10n : U / 10000n;
  return ((abs(cost) * U) / (abs(size) * step)) * step;
};
const blank = () => ({ cashMade: 0n, qty: 0n, cost: 0n, fees: 0n, closed: 0n, paid: 0n });
export function tally(raw, marks) {
  const lots = new Map(),
    held = new Map(),
    ended = [],
    orders = new Map(),
    wrong = [];
  let cash = raw.start + raw.transfers,
    fees = 0n,
    result = 0n,
    paid = 0n,
    marked = 0n;
  const changes = [...raw.funding, ...raw.fills].sort(
    (a, b) => Date.parse(a.periodAt ?? a.filledAt) - Date.parse(b.periodAt ?? b.filledAt),
  );
  for (const x of changes) {
    const m = x.symbol;
    if (x.periodAt) {
      paid += x.amount;
      cash += x.amount;
      if (!held.has(m)) wrong.push('funding period');
      else held.get(m).paid += x.amount;
      continue;
    }
    const { price, amount, venueFee, builderFee } = x;
    const fee = venueFee + builderFee,
      usd = product(price, amount),
      buy = x.side === 'buy';
    const id = x.venueClientOrderId ?? 'fill:' + x.fillId;
    const r = orders.get(id) ?? { qty: 0n, fee: 0n, worth: 0n, m, asset: x.feeAsset, received: 0n, closed: null, starts: 0n };
    r.qty += amount;
    r.worth += usd;
    r.fee += fee;
    orders.set(id, r);
    if (m.endsWith('-USDC')) {
      const asset = m.slice(0, -5);
      const lot = lots.get(asset) ?? { qty: 0n, cost: 0n };
      if (buy) {
        lot.qty += amount - fee;
        lot.cost += product(amount - fee, price);
        cash -= usd;
        fees += product(fee, price);
        r.received += amount - fee;
      } else {
        const sold = (lot.cost * amount + lot.qty - 1n) / lot.qty;
        lot.qty -= amount;
        lot.cost -= sold;
        cash += usd - fee;
        fees += fee;
        result += usd - sold;
        r.received += usd - fee;
      }
      if (lot.qty < 0n) wrong.push('inventory');
      lots.set(asset, lot);
      continue;
    }
    fees += fee;
    cash -= fee;
    let p = held.get(m) ?? blank();
    const before = p.qty,
      delta = buy ? amount : -amount,
      after = before + delta;
    r.flat = after === 0n;
    if (before !== x.positionBefore) wrong.push('before');
    const cuts = before * delta < 0n ? min(amount, abs(before)) : 0n;
    r.starts += (fee * (amount - cuts)) / amount;
    if (cuts) {
      const micro = U / 1000000n;
      const remainder = ((p.cost * (abs(before) - cuts)) / (abs(before) * micro)) * micro;
      const removed = p.cost - remainder;
      const realised = product(price - basis(m, p.cost, before), before > 0n ? cuts : -cuts);
      const change = product(price, before > 0n ? cuts : -cuts) - removed;
      if (x.realisedPnl !== realised) wrong.push('published result');
      if ((x.settledPnl ?? x.realisedPnl) !== change) wrong.push('settlement');
      p.cost -= removed;
      p.closed += change;
      cash += change;
      p.cashMade += change;
      result += change;
      r.closed = (r.closed ?? 0n) + change;
    }
    if (before !== 0n && before * after <= 0n) {
      const carry = (fee * abs(after)) / amount;
      r.whole = p.closed + p.paid - p.fees - fee + carry;
      ended.push({
        m,
        id: x.fillId,
        cashNet: p.cashMade + p.paid - p.fees - fee + carry,
        net: p.closed + p.paid - p.fees - fee + carry,
        at: Date.parse(x.filledAt),
      });
      p = blank();
      p.fees = carry;
    } else p.fees += fee;
    p.qty = after;
    p.cost += product(amount - cuts, price) * (buy ? 1n : -1n);
    if (after === 0n) held.delete(m);
    else held.set(m, p);
  }
  for (const [m, p] of held) {
    p.pnl = product(p.qty, marks.get(m.slice(0, -5))) - p.cost;
    p.entry = basis(m, p.cost, p.qty);
    marked += p.pnl;
  }
  return { cash, fees, result, paid, equity: cash + marked, held, lots, ended, orders, wrong };
}

export function compare(raw, b, v) {
  const errs = [...b.wrong];
  const eq = (k, a, want) => {
    if (a !== want) errs.push(k);
  };
  const cents = (k, a, n) => eq(k, money(num(a)), money(n));
  eq('cash', v.balances[0].total, b.cash);
  eq('equity', v.equity, b.equity);
  for (const bal of v.balances) {
    eq('split', bal.free + bal.locked, bal.total);
    if (bal.asset !== 'USDC') eq('inventory', bal.total, b.lots.get(bal.asset)?.qty ?? 0n);
  }
  for (const [asset, l] of b.lots) eq('balance', v.balances.find((x) => x.asset === asset)?.total ?? 0n, l.qty);
  eq('owner', v.fillIds.join(), raw.fills.map((x) => x.fillId).join());
  eq(
    'open orders',
    v.liveIds.slice().sort().join(),
    raw.live
      .map((x) => x.venueClientOrderId)
      .sort()
      .join(),
  );
  eq('one order', new Set(v.historyIds).size, v.historyIds.length);
  eq('history', v.historyIds.slice().sort().join(), raw.ids.slice().sort().join());
  eq('count', v.positions.length, b.held.size);
  eq('trades', v.running.length, b.held.size);
  eq('closed count', v.ended.length, b.ended.length);
  for (const t of b.ended) {
    const item = v.ended.find((x) => x.market === t.m && x.closedAt === t.at && x.closingFillId === t.id);
    if (!item) errs.push('closed time');
    else {
      eq('closed result', num(item.result), t.net);
      eq('activity link', v.links.get(t.id), item.id);
    }
  }
  for (const [m, p] of b.held) {
    const pos = v.positions.find((x) => x.symbol === m),
      side = p.qty > 0n ? 'long' : 'short';
    if (!pos) {
      errs.push('missing position');
      continue;
    }
    eq('direction', pos.side, side);
    eq('quantity', pos.size, abs(p.qty));
    eq('average', pos.entryPrice, p.entry);
    eq('unrealised', pos.unrealisedPnl, p.pnl);
    const deal = v.deals[m];
    eq('status', deal?.is, 'open');
    if (deal) {
      eq('deal quantity', num(deal.open), abs(p.qty));
      eq('deal side', deal.side, side);
      eq('deal entry', num(deal.entry), p.entry);
      eq('deal net', num(deal.net), p.closed - p.fees + p.paid);
      const total = v.totals[m],
        actual = p.closed - p.fees + p.paid + p.pnl;
      if (!total?.whole) errs.push('missing total');
      else {
        eq('open total', num(total.value), actual);
        const said = total.says.replace('−', '-').replaceAll(/[+$,]/g, '');
        const places = said.split('.')[1]?.length ?? 0;
        const unit = 10n ** BigInt(18 - places);
        const check = ((abs(actual) + unit / 2n) / unit) * unit * (actual < 0n ? -1n : 1n);
        eq('written total', num(said), check);
      }
    }
    const soFar = v.soFar[m];
    if (!soFar) errs.push('missing result');
    else cents('running result', soFar.net, p.closed - p.fees + p.paid);
    const triggers = raw.live.filter(
      (o) =>
        o.symbol === m &&
        o.reduceOnly &&
        !o.waitsForEntry &&
        o.side === (p.qty > 0n ? 'sell' : 'buy') &&
        o.trigger?.role === 'stop_loss' &&
        o.trigger.state === 'waiting',
    );
    const covers = sum(triggers, (x) => x.remaining || abs(p.qty));
    eq('protection', v.bare[m], abs(p.qty) - min(covers, abs(p.qty)));
  }
  eq('receipts', v.receipts.length, b.orders.size);
  for (const r of v.receipts) {
    const t = b.orders.get(r.id);
    if (!t) {
      errs.push('receipt owner');
      continue;
    }
    eq('receipt amount', num(r.size), t.qty);
    eq('receipt fee', num(r.fee.amount), t.fee);
    eq('receipt price', num(r.price), (t.worth * U + t.qty / 2n) / t.qty);
    if (t.m.endsWith('-USDC')) eq('received', num(r.arrives.amount), t.received);
    if (t.flat !== undefined) eq('flat receipt', r.did === 'closed', t.flat);
    if (t.whole !== undefined) eq('whole', r.whole == null ? null : num(r.whole), t.whole);
    // The total cash effect of the order also pays to start the new side. The close itself doesn't.
    if (t.closed !== null) {
      eq('receipt close', num(r.brings), t.closed - (t.fee - t.starts));
      eq('receipt net', num(r.brings) - t.starts, t.closed - t.fee);
    }
  }
  cents('activity fees', v.sums.fees, -b.fees);
  cents('activity net', v.sums.earned, b.result + b.paid - b.fees);
  eq('funding', num(v.sums.funding), b.paid);
  eq('unknown', v.unknown, null);
  return [...new Set(errs)];
}
