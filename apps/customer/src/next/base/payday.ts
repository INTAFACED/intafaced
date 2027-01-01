import { noLess } from './cents.ts';
import type { Dec, Time } from '../plug.ts';
import type { PastPay } from '../plug/payday.ts';
import { add, cmp, div, max, min, mul, round, sub } from './dec.ts';

const DAY = 86_400_000;

export interface Budget {
  fee: Dec;
  startingCash: Dec;
  rent: Dec;
  day: number;
  rule: 'dollars' | 'percent';
  amount: Dec;
}

/** Only a closed week earns a payday. Losses offset later wins, including across a month end. */
export function earned(net: Dec, high: Dec, rule: Pick<Budget, 'rule' | 'amount' | 'fee'>): Dec {
  const fresh = max('0', sub(net, high));
  const room = max('0', sub(fresh, rule.fee));
  const ask = rule.rule === 'dollars' ? rule.amount : mul(fresh, div(rule.amount, '100', 'floor'), 'floor');
  return round(min(room, ask), 6, 'floor');
}

// The least new profit that could fund one month's bill in one unobstructed payday.
// A recovery from a loss earns nothing until the previous high has been reached.
export function enoughForMonth(plan: Budget): Dec | null {
  if (plan.rule !== 'percent' || cmp(plan.amount, '0') <= 0 || cmp(plan.amount, '100') > 0) return null;
  const byShare = div(mul(plan.rent, '100', 'ceil'), plan.amount, 'ceil');
  return noLess(max(add(plan.rent, plan.fee), byShare));
}

function openAt(past: PastPay, at: Time) {
  return [
    ...new Set([
      ...past.trades.filter((t) => t.openedAt < at && t.closedAt >= at).map((t) => t.market),
      ...past.open.filter((t) => t.openedAt === null || t.openedAt < at).map((t) => t.market),
    ]),
  ];
}

/** A counterfactual with unchanged fills. It never forecasts margin or promises an executable transfer.
 * Withdrawals are evidence only. Both paths start with the same money outside trading. */
export function replayPay(past: PastPay, now: Time, plan: Budget) {
  const today = Math.floor(now / DAY) * DAY;
  const start = Math.max(today - 90 * DAY, Math.ceil((past.from ?? 0) / DAY) * DAY);
  const trades = past.trades.filter((t) => t.closedAt >= start && t.closedAt < today);
  const withdrawals = past.withdrawals.filter((m) => m.at >= start && m.at < today).map((m) => ({ ...m, markets: openAt(past, m.at) }));
  let net = '0',
    high = '0',
    without = plan.startingCash,
    withPay = without;
  let week = start;
  const periods = [];
  const charges = [];
  for (let at = start; at <= today; at += DAY) {
    const date = new Date(at);
    if ((date.getUTCDay() === 5 || at === today) && at > week) {
      const closed = trades.filter((t) => t.closedAt >= week && t.closedAt < at);
      const change = add(...closed.map((t) => t.result));
      net = add(net, change);
      const friday = date.getUTCDay() === 5;
      const offer = friday ? earned(net, high, plan) : '0';
      const held = cmp(offer, '0') > 0 ? openAt(past, at) : [];
      const pay = held.length ? '0' : offer;
      if (cmp(pay, '0') > 0) high = net;
      withPay = add(withPay, pay);
      periods.push({ week, at, closed, change, pay, held, offer, friday });
      week = at;
    }
    if (at === today) break;
    // A bill on the 31st falls on the last day of shorter months. Friday pays before the bill.
    if (date.getUTCDate() === plan.day || (date.getUTCDate() < plan.day && new Date(at + DAY).getUTCDate() === 1)) {
      without = sub(without, plan.rent);
      withPay = sub(withPay, plan.rent);
      charges.push({ at, without, withPay });
    }
  }
  const full = periods.filter((p) => p.at - p.week === 7 * DAY);
  return {
    fee: plan.fee,
    needed: enoughForMonth(plan),
    share: plan.amount,
    days: Math.max(0, (today - start) / DAY),
    net,
    paydays: periods.filter((p) => cmp(p.pay, '0') > 0).length,
    // Short histories can begin after the bill date. Compare one bill with the money now,
    // without recording a fictional charge or counting an unfinished week as a payday.
    ifDueNow: charges.length === 0 ? { withPay: sub(withPay, plan.rent), without: sub(without, plan.rent) } : null,
    start,
    today,
    periods,
    charges,
    withdrawals,
    worst: full.reduce<(typeof periods)[number] | null>((low, p) => (!low || cmp(p.change, low.change) < 0 ? p : low), null),
    missed: charges.find((c) => cmp(c.without, '0') < 0),
    after: charges.find((c) => cmp(c.withPay, '0') < 0),
    paid: sub(withPay, without),
  };
}
