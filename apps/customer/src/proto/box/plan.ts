/** TRIAL ONLY. What a form would do, worked out in full before anything is confirmed. Pure: it changes nothing. */
import { num } from '../../data/figures';
import { ratio, str, times, type Scaled } from '../../data/decimal';
import { apply, baseOf, coinName, coinOf, feeOn, futuresAfterClose, getWorld, n } from './store';
import type { FormSpec } from './actions';

export type Line = { label: string; value: string; tone?: 'up' | 'down' | 'warn' };
export type Change = { label: string; before: string; after: string };
export type Plan = {
  title: string;
  coin?: string;
  from: { label: string; value: string; was?: string };
  to: { label: string; value: string; was?: string };
  lines: Line[];
  changes: Change[];
  /** The price shown in the review comes with its age. */
  price: string | null;
  cta: string;
  /** Why it can't go on, or null. */
  problem: string | null;
  /** A way out of the problem that is itself only a form. */
  fix?: { label: string; spec: FormSpec };
  done: { title: string; sub: string };
  commit: () => void;
};

const usdc = (v: Scaled) => `${num.cents(str(v))} USDC`;
const coins = (v: Scaled, coin: string) => `${num.coin(str(v))} ${coin}`;
const NO_FEE: Line = { label: 'Fee, at most', value: 'shown here, the demo has none for this', tone: 'warn' };

export function planOf(spec: FormSpec): Plan | null {
  const w = getWorld();
  if (spec.form === 'trade') {
    const c = coinOf(spec.coin);
    if (!c) return null;
    const last = n(c.last);
    const typed = n(spec.amount);
    const inUsdc = (spec.unit ?? (spec.side === 'buy' ? 'usdc' : 'coin')) === 'usdc';
    const pay = inUsdc ? typed : times(typed, last);
    const get = inUsdc ? (ratio(typed, last) ?? 0n) : typed;
    const fee = feeOn(pay, 'spot');
    const spot = n(w.cash.spot);
    const held = n(w.held[spec.coin]);
    const buying = spec.side === 'buy';
    const cost = pay + (fee ?? 0n);
    const short = buying && cost > spot;
    const missing = cost - spot;
    const problem =
      typed <= 0n ? '' : pay < n('10') ? 'The least you can trade is 10 USDC.' : short ? `Your Spot account has ${usdc(spot)}.` : !buying && get > held ? `You have ${coins(held, spec.coin)}.` : null;
    const after = buying ? spot - cost : spot + pay - (fee ?? 0n);
    return {
      title: `${buying ? 'Buy' : 'Sell'} ${c.name}`,
      coin: spec.coin,
      from: buying ? { label: 'You pay', value: usdc(pay) } : { label: 'You sell', value: coins(get, spec.coin) },
      to: buying ? { label: 'You get about', value: coins(get, spec.coin) } : { label: 'You get about', value: usdc(pay) },
      price: c.last,
      lines: [fee === null ? NO_FEE : { label: 'Fee, at most', value: usdc(fee) }],
      changes: [
        { label: 'Cash in Spot', before: num.price(str(spot)), after: after < 0n ? 'not enough' : `${num.price(str(after))} USDC` },
        { label: `${c.name} in Spot`, before: num.coin(str(held)), after: !buying && get > held ? 'not enough' : coins(buying ? held + get : held - get, spec.coin) },
      ],
      cta: `${buying ? 'Buy' : 'Sell'} ${c.name}`,
      problem,
      fix: short && missing <= n(w.cash.futures) ? { label: `Move ${usdc(missing)} from Futures first`, spec: { form: 'move', from: 'futures', amount: str(missing) } } : undefined,
      done: buying
        ? { title: `Bought ${coins(get, spec.coin)}`, sub: `Paid ${usdc(cost)}, fee included` }
        : { title: `Sold ${coins(get, spec.coin)}`, sub: `You got ${usdc(pay - (fee ?? 0n))}` },
      commit: () => apply.trade(spec.side, spec.coin, get, pay, fee ?? 0n),
    };
  }
  if (spec.form === 'close') {
    const p = w.positions.find((x) => x.symbol === spec.symbol);
    if (!p) return null;
    const half = spec.part === 'half';
    const size = n(p.size);
    const cut = half ? size / 2n : size;
    const result = half ? n(p.unrealisedPnl) / 2n : n(p.unrealisedPnl);
    const freed = half ? n(p.margin) / 2n : n(p.margin);
    const value = times(cut, n(p.markPrice));
    const fee = feeOn(value, 'perp');
    const name = coinName(baseOf(p.symbol));
    const free = n(w.cash.futures);
    return {
      title: `Close ${half ? 'half' : 'all'} of your ${name} ${p.side}`,
      coin: p.coin,
      from: { label: p.side === 'long' ? 'You sell' : 'You buy back', value: coins(cut, p.coin) },
      to: { label: 'You keep', value: half ? coins(size - cut, p.coin) : 'nothing open' },
      price: p.markPrice,
      lines: [
        { label: 'Your result', value: `about ${num.moneyChange(str(result))}`, tone: result < 0n ? 'down' : 'up' },
        fee === null ? NO_FEE : { label: 'Fee, at most', value: usdc(fee) },
        { label: 'Safety', value: `can only shrink your ${p.side}` },
      ],
      changes: [
        { label: `${name} ${p.side}`, before: num.coin(p.size), after: coins(size - cut, p.coin) },
        { label: 'Free in Futures', before: num.price(str(free)), after: `${num.price(str(futuresAfterClose(freed, fee ?? 0n)))} USDC` },
      ],
      cta: half ? 'Close half' : 'Close all',
      problem: null,
      done: {
        title: `Closed ${half ? 'half' : 'all'} of your ${name} ${p.side}`,
        sub: half ? `You still hold ${coins(size - cut, p.coin)}` : `Result about ${num.moneyChange(str(result))}`,
      },
      commit: () => apply.close(spec.symbol, spec.part, freed, fee ?? 0n),
    };
  }
  if (spec.form === 'move') {
    const amount = n(spec.amount);
    const toFutures = spec.from === 'spot';
    const to = toFutures ? 'futures' : 'spot';
    const name = { spot: 'Spot', futures: 'Futures' } as const;
    const a = n(w.cash[spec.from]);
    const b = n(w.cash[to]);
    return {
      title: spec.amount && amount > 0n ? `Move ${num.coin(spec.amount)} USDC` : `Move to ${name[to]}`,
      from: { label: name[spec.from], was: num.price(str(a)), value: amount > a ? 'not enough' : num.price(str(a - amount)) },
      to: { label: name[to], was: num.price(str(b)), value: num.price(str(b + amount)) },
      price: null,
      lines: [
        { label: 'You move', value: usdc(amount) },
        { label: 'Fee', value: 'none' },
        { label: 'Arrives', value: 'as soon as it’s confirmed' },
      ],
      changes: [],
      cta: `Move ${num.coin(str(amount))} USDC`,
      problem: amount <= 0n ? '' : amount > a ? `${name[spec.from]} has ${usdc(a)} free.` : null,
      done: { title: `Moved ${num.coin(str(amount))} USDC to ${name[to]}`, sub: `You can use ${usdc(b + amount)} there` },
      commit: () => apply.move(spec.from, amount),
    };
  }
  if (spec.form === 'alert') {
    const c = coinOf(spec.coin);
    if (!c) return null;
    const at = n(spec.amount);
    const last = n(c.last);
    const when = at > last ? 'above' : 'below';
    const gap = last > 0n ? (ratio(at > last ? at - last : last - at, last) ?? 0n) : 0n;
    const price = num.price(str(at));
    return {
      title: `Tell me about ${c.name}`,
      coin: spec.coin,
      from: { label: 'Now', value: num.price(c.last) },
      to: { label: 'Tell me at', value: price },
      price: c.last,
      lines: [
        { label: 'When', value: `${c.name} goes ${when} ${price}` },
        { label: 'That is', value: `${num.share(str(gap))} away` },
        { label: 'Money', value: 'nothing is bought or sold' },
      ],
      changes: [],
      cta: 'Tell me',
      problem: at <= 0n ? '' : at === last ? 'That is the price right now.' : null,
      done: { title: `We’ll tell you when ${c.name} is ${when} ${price}`, sub: `${num.share(str(gap))} away now` },
      commit: () => apply.alert(spec.coin, str(at), when),
    };
  }
  const o = w.orders.find((x) => x.id === spec.id);
  if (!o) return null;
  return {
    title: 'Cancel this order',
    coin: o.coin,
    from: { label: o.side === 'buy' ? 'Waiting to buy' : 'Waiting to sell', value: coins(n(o.amount), o.coin) },
    to: { label: 'After', value: 'no order' },
    price: coinOf(o.coin)?.last ?? null,
    lines: [
      { label: 'Your order’s price', value: num.price(o.price) },
      { label: 'Fee', value: 'none' },
    ],
    changes: [],
    cta: 'Cancel the order',
    problem: null,
    done: { title: 'Order cancelled', sub: `${o.side === 'buy' ? 'Buy' : 'Sell'} ${coins(n(o.amount), o.coin)} at ${num.price(o.price)}` },
    commit: () => apply.cancel(o.id),
  };
}
export const needsAmount = (spec: FormSpec) => spec.form === 'trade' || spec.form === 'move' || spec.form === 'alert';
