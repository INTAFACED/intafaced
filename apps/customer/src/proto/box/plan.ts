import { num } from '../../data/figures';
import { add, ratio, str, sub, times, type Scaled } from '../../data/decimal';
import { apply, baseOf, coinName, coinOf, feeOn, futuresAfterClose, getWorld, n, positionId, type Position } from './store';
import { takeNextClose } from './demo-hooks';
import type { FormSpec, PerpSpec } from './actions';
import { normalizeAmountToken } from './search';

export type Line = { label: string; value: string; tone?: 'up' | 'down' | 'warn' };
export type Change = { label: string; before: string; after: string };
export type Plan = {
  title: string;
  coin?: string;
  from: { label: string; value: string; was?: string };
  to: { label: string; value: string; was?: string };
  lines: Line[];
  changes: Change[];
  price: string | null;
  cta: string;
  danger?: boolean;
  problem: string | null;
  beside?: { text: string; hidden: string };
  wrong?: { takeProfit?: string; stopLoss?: string };
  fix?: { label: string; hidden: string; spec: FormSpec };
  done: { title: string; sub: string };
  about?: string;
  commit: (key?: string) => void | readonly Outcome[];
};

export type Outcome = {
  symbol: string;
  label: string;
  key: string;
  status: 'closed' | 'refused' | 'unknown' | 'skipped';
  note?: string;
};

export class UnknownOutcome extends Error {}

export type Closer = (symbol: string, part: 'half' | 'all', freed: Scaled, fee: Scaled) => void;

const usdc = (v: Scaled) => `${num.cents(str(v))} USDC`;
const coins = (v: Scaled, coin: string) => `${num.coin(str(v))} ${coin}`;

const fromFutures = (missing: Scaled): NonNullable<Plan['fix']> => ({
  label: `Move ${usdc(missing)} from Futures first`,
  hidden: 'Move the rest from Futures first',
  spec: { form: 'move', from: 'futures', amount: str(missing) },
});
type Limit = { problem: string; beside: NonNullable<Plan['beside']> };
const tooMuch = (place: 'Spot' | 'Futures' | 'You', figure: string): Limit =>
  place === 'You'
    ? { problem: `That is more than you have: ${figure}.`, beside: { text: `You have ${figure}`, hidden: 'More than you have' } }
    : {
        problem: `That is more than your ${place} account has: ${figure}.`,
        beside: { text: `${place} has ${figure}`, hidden: `More than ${place} has` },
      };
const TOO_LITTLE_TO_CONVERT: Limit = {
  problem: 'The least you can convert is 10 USDC worth.',
  beside: { text: 'At least 10 USDC worth', hidden: 'At least 10 USDC worth' },
};
const orLimit = (problem: string | null, limit: Limit | null | false): Pick<Plan, 'problem' | 'beside'> =>
  problem === null && limit ? limit : { problem };
const NO_FEE: Line = { label: 'Fee, at most', value: 'shown here, the demo has none for this', tone: 'warn' };

const unitPrice = (asset: string): Scaled | null => {
  if (asset === 'USDC') return n('1');
  const c = coinOf(asset);
  return c ? n(c.last) : null;
};

export function planOf(spec: FormSpec): Plan | null {
  const w = getWorld();
  if (spec.form === 'flatten') return flattenPlan(w.positions);
  if (spec.form === 'trade' && spec.market === 'perp') return perpPlan(spec);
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
    const refusal = orLimit(
      typed <= 0n ? '' : pay < n('10') ? 'The least you can trade is 10 USDC.' : null,
      short ? tooMuch('Spot', usdc(spot)) : !buying && get > held && tooMuch('You', coins(held, spec.coin)),
    );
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
        {
          label: `${c.name} in Spot`,
          before: num.coin(str(held)),
          after: !buying && get > held ? 'not enough' : coins(buying ? held + get : held - get, spec.coin),
        },
      ],
      cta: `${buying ? 'Buy' : 'Sell'} ${c.name}`,
      ...refusal,
      fix: short && missing <= n(w.cash.futures) ? fromFutures(missing) : undefined,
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
      danger: !half,
      problem: null,
      done: {
        title: `Closed ${half ? 'half' : 'all'} of your ${name} ${p.side}`,
        sub: half ? `You still hold ${coins(size - cut, p.coin)}` : `Result about ${num.moneyChange(str(result))}`,
      },
      about: `${positionId(p)}:${p.side}:${p.size}`,
      commit: () => apply.close(spec.symbol, spec.part, freed, fee ?? 0n),
    };
  }
  if (spec.form === 'protect') {
    const p = w.positions.find((x) => x.symbol === spec.symbol);
    if (!p) return null;
    const mark = n(p.markPrice);
    const tp = spec.takeProfit ? n(spec.takeProfit) : 0n;
    const sl = spec.stopLoss ? n(spec.stopLoss) : 0n;
    const hasTp = tp > 0n;
    const hasSl = sl > 0n;
    const name = coinName(p.coin);
    const isLong = p.side === 'long';
    const wrong: NonNullable<Plan['wrong']> = {};
    if (hasTp && (isLong ? tp <= mark : tp >= mark))
      wrong.takeProfit = `Take profit must be ${isLong ? 'above' : 'below'} ${num.price(p.markPrice)}.`;
    if (hasSl && (isLong ? sl >= mark : sl <= mark))
      wrong.stopLoss = `Stop loss must be ${isLong ? 'below' : 'above'} ${num.price(p.markPrice)}.`;
    const problem = !hasTp && !hasSl ? '' : (wrong.takeProfit ?? wrong.stopLoss ?? null);
    const prev = w.protections[p.symbol];
    return {
      title: `Protect ${name} ${p.side}`,
      coin: p.coin,
      from: { label: 'Take profit', value: hasTp ? num.price(str(tp)) : 'Not set' },
      to: { label: 'Stop loss', value: hasSl ? num.price(str(sl)) : 'Not set' },
      price: p.markPrice,
      lines: [
        { label: 'Position', value: `${coins(n(p.size), p.coin)} ${p.side}` },
        { label: 'Entry price', value: num.price(p.entryPrice) },
        { label: 'Safety', value: `can only shrink your ${p.side}` },
      ],
      changes: [
        {
          label: 'Take profit',
          before: prev?.takeProfit ? num.price(prev.takeProfit) : 'none',
          after: hasTp ? num.price(str(tp)) : 'none',
        },
        { label: 'Stop loss', before: prev?.stopLoss ? num.price(prev.stopLoss) : 'none', after: hasSl ? num.price(str(sl)) : 'none' },
      ],
      cta: 'Save protection',
      problem,
      wrong,
      done: {
        title: `Protected ${name} ${p.side}`,
        sub: [hasTp ? `TP ${num.price(str(tp))}` : null, hasSl ? `SL ${num.price(str(sl))}` : null].filter(Boolean).join(', '),
      },
      about: `${positionId(p)}:${p.side}:${p.size}`,
      commit: () => apply.protect(p.symbol, hasTp ? str(tp) : null, hasSl ? str(sl) : null),
    };
  }
  if (spec.form === 'reverse') {
    const p = w.positions.find((x) => x.symbol === spec.symbol);
    if (!p) return null;
    const size = n(p.size);
    const value = times(size, n(p.markPrice));
    const singleFee = feeOn(value, 'perp');
    const fee = singleFee === null ? null : add(singleFee, singleFee);
    const name = coinName(p.coin);
    const nextSide = p.side === 'long' ? 'short' : 'long';
    const free = n(w.cash.futures);
    const shortCash = fee !== null && fee > free;
    return {
      title: `Reverse ${name} to ${nextSide}`,
      coin: p.coin,
      from: { label: 'Now open', value: `${coins(size, p.coin)} ${p.side}` },
      to: { label: 'After reverse', value: `${coins(size, p.coin)} ${nextSide}` },
      price: p.markPrice,
      lines: [
        { label: 'Closes at mark', value: num.price(p.markPrice) },
        { label: 'Current P&L settled', value: num.moneyChange(p.unrealisedPnl), tone: n(p.unrealisedPnl) < 0n ? 'down' : 'up' },
        fee === null ? NO_FEE : { label: 'Fee, at most', value: usdc(fee) },
      ],
      changes: [
        { label: `${name} direction`, before: p.side, after: nextSide },
        { label: 'Free in Futures', before: num.price(str(free)), after: `${num.price(str(sub(free, fee ?? 0n)))} USDC` },
      ],
      cta: `Reverse to ${nextSide}`,
      danger: true,
      problem: shortCash ? `Futures has ${usdc(free)} free for the fee.` : null,
      done: {
        title: `Reversed ${name} to ${nextSide}`,
        sub: `Now ${coins(size, p.coin)} ${nextSide} at ${num.price(p.markPrice)}`,
      },
      about: `${positionId(p)}:${p.side}:${p.size}`,
      commit: () => apply.reverse(p.symbol, fee ?? 0n),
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
      ...orLimit(amount <= 0n ? '' : null, amount > a && tooMuch(spec.from === 'spot' ? 'Spot' : 'Futures', usdc(a))),
      done: { title: `Moved ${num.coin(str(amount))} USDC to ${name[to]}`, sub: `You can use ${usdc(b + amount)} there` },
      commit: () => apply.move(spec.from, amount),
    };
  }
  if (spec.form === 'deposit') {
    const amount = n(spec.amount);
    const spot = n(w.cash.spot);
    const method = spec.method ?? 'bank';
    return {
      title: amount > 0n ? `Deposit ${num.coin(str(amount))} USDC` : 'Deposit USDC',
      from: { label: method === 'bank' ? 'Bank transfer' : 'External wallet', value: usdc(amount) },
      to: { label: 'Cash in Spot', was: num.price(str(spot)), value: num.price(str(add(spot, amount))) },
      price: null,
      lines: [
        { label: 'Method', value: method === 'bank' ? 'Bank transfer' : 'Crypto wallet' },
        { label: 'Fee', value: 'none' },
      ],
      changes: [{ label: 'Cash in Spot', before: num.price(str(spot)), after: `${num.price(str(add(spot, amount)))} USDC` }],
      cta: `Deposit ${num.coin(str(amount))} USDC`,
      problem: amount <= 0n ? '' : amount < n('10') ? 'The least you can deposit is 10 USDC.' : null,
      done: { title: `Deposited ${num.coin(str(amount))} USDC`, sub: `Cash in Spot is now ${usdc(add(spot, amount))}` },
      commit: () => apply.deposit(amount),
    };
  }
  if (spec.form === 'withdraw') {
    const amount = n(spec.amount);
    const spot = n(w.cash.spot);
    const method = spec.method ?? 'bank';
    const short = amount > spot;
    const missing = amount - spot;
    return {
      title: amount > 0n ? `Withdraw ${num.coin(str(amount))} USDC` : 'Withdraw USDC',
      from: { label: 'Cash in Spot', was: num.price(str(spot)), value: short ? 'not enough' : num.price(str(sub(spot, amount))) },
      to: { label: method === 'bank' ? 'Bank account' : 'External wallet', value: usdc(amount) },
      price: null,
      lines: [
        { label: 'Method', value: method === 'bank' ? 'Bank transfer' : 'Crypto wallet' },
        { label: 'Fee', value: 'none' },
      ],
      changes: [
        { label: 'Cash in Spot', before: num.price(str(spot)), after: short ? 'not enough' : `${num.price(str(sub(spot, amount)))} USDC` },
      ],
      cta: `Withdraw ${num.coin(str(amount))} USDC`,
      danger: true,
      ...orLimit(
        amount <= 0n ? '' : amount < n('10') ? 'The least you can withdraw is 10 USDC.' : null,
        short && tooMuch('Spot', usdc(spot)),
      ),
      fix: short && missing <= n(w.cash.futures) ? fromFutures(missing) : undefined,
      done: { title: `Withdrew ${num.coin(str(amount))} USDC`, sub: `Cash left in Spot: ${usdc(sub(spot, amount))}` },
      commit: () => apply.withdraw(amount),
    };
  }
  if (spec.form === 'convert') {
    const fromPrice = unitPrice(spec.from);
    const toPrice = unitPrice(spec.to);
    if (!fromPrice || !toPrice || fromPrice <= 0n || toPrice <= 0n) return null;
    const give = n(spec.amount);
    const valueUsdc = times(give, fromPrice);
    const fee = feeOn(valueUsdc, 'spot') ?? 0n;
    const netUsdc = valueUsdc > fee ? sub(valueUsdc, fee) : 0n;
    const receive = ratio(netUsdc, toPrice) ?? 0n;
    const avail = spec.from === 'USDC' ? n(w.cash.spot) : n(w.held[spec.from]);
    const destNow = spec.to === 'USDC' ? n(w.cash.spot) : n(w.held[spec.to]);
    const short = give > avail;
    const same = spec.from === spec.to;
    const problem = same ? 'Pick two different assets.' : give <= 0n ? '' : null;
    const little = valueUsdc < n('10');
    const rate = ratio(fromPrice, toPrice) ?? 0n;
    return {
      title: `Convert ${spec.from} to ${spec.to}`,
      coin: spec.from === 'USDC' ? spec.to : spec.from,
      from: { label: 'You convert', value: coins(give, spec.from) },
      to: { label: 'You get about', value: coins(receive, spec.to) },
      price: str(rate),
      lines: [
        { label: 'Rate', value: `1 ${spec.from} = ${num.coin(str(rate))} ${spec.to}` },
        feeOn(valueUsdc, 'spot') === null ? NO_FEE : { label: 'Fee, at most', value: usdc(fee) },
      ],
      changes: [
        {
          label: `${spec.from} in Spot`,
          before: coins(avail, spec.from),
          after: short ? 'not enough' : coins(sub(avail, give), spec.from),
        },
        { label: `${spec.to} in Spot`, before: coins(destNow, spec.to), after: coins(add(destNow, receive), spec.to) },
      ],
      cta: `Convert to ${spec.to}`,
      ...orLimit(problem, little ? TOO_LITTLE_TO_CONVERT : short && tooMuch('You', coins(avail, spec.from))),
      done: {
        title: `Converted ${coins(give, spec.from)} to ${coins(receive, spec.to)}`,
        sub: `Fee included`,
      },
      commit: () => apply.convert(spec.from, spec.to, give, receive),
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
  if (spec.form !== 'cancel') return null;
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
    danger: true,
    problem: null,
    done: { title: 'Order cancelled', sub: `${o.side === 'buy' ? 'Buy' : 'Sell'} ${coins(n(o.amount), o.coin)} at ${num.price(o.price)}` },
    about: o.id,
    commit: () => apply.cancel(o.id),
  };
}

export const needsAmount = (spec: FormSpec) =>
  (spec.form === 'trade' && spec.market !== 'perp') ||
  spec.form === 'move' ||
  spec.form === 'deposit' ||
  spec.form === 'withdraw' ||
  spec.form === 'convert' ||
  spec.form === 'protect' ||
  spec.form === 'alert';

export function goneOf(spec: FormSpec): string {
  if (spec.form === 'close' || spec.form === 'protect' || spec.form === 'reverse')
    return 'This position is no longer open. Nothing was sent.';
  if (spec.form === 'cancel') return 'This order is no longer waiting. Nothing was sent.';
  if (spec.form === 'flatten') return 'You have no open positions to close. Nothing was sent.';
  if (spec.form === 'trade' || spec.form === 'alert' || spec.form === 'convert')
    return 'This market is no longer listed. Nothing was sent.';
  return 'This can no longer be done as shown. Nothing was sent.';
}

const SLIPPAGE = n('0.01');
const MAINTENANCE = n('0.005');
const ONE = n('1');
const ESTIMATE = 'estimate on demo data';

const worstFor = (side: 'long' | 'short', mark: Scaled, closing: boolean) =>
  (side === 'long') === closing ? times(mark, ONE - SLIPPAGE) : times(mark, ONE + SLIPPAGE);

const closeKeyOf = (p: Position, part: 'half' | 'all') =>
  part === 'all' ? `close-all:${positionId(p)}` : `close-half:${positionId(p)}:${p.size}`;

const unknownIds = new Set<string>();
function resultUnknown(p: Position): boolean {
  for (const id of unknownIds) if (!getWorld().positions.some((x) => positionId(x) === id)) unknownIds.delete(id);
  return unknownIds.has(positionId(p));
}

const demoClose: Closer = (symbol, part, freed, fee) => {
  const answer = takeNextClose();
  if (answer === 'refuse') throw new Error('The demo venue refused this close.');
  if (answer === 'unknown') throw new UnknownOutcome('The demo venue gave no answer.');
  apply.close(symbol, part, freed, fee);
};

const aboutOf = (shown: readonly { id: string; side: string; size: string }[]) => shown.map((x) => `${x.id}:${x.side}:${x.size}`).join(',');

type Shown = { id: string; symbol: string; side: 'long' | 'short'; size: string; label: string; key: string };

function sendCloses(close: Closer, shown: readonly (Shown & { part: 'half' | 'all'; freed: Scaled; fee: Scaled })[]): Outcome[] {
  return shown.map((x) => {
    const base = { symbol: x.symbol, label: x.label, key: `trial:${x.key}` };
    const now = getWorld().positions.find((p) => p.symbol === x.symbol);
    if (!now) return { ...base, status: 'skipped', note: 'was already closed, nothing sent' };
    if (positionId(now) !== x.id) return { ...base, status: 'skipped', note: 'was replaced since it was shown, nothing sent' };
    if (now.size !== x.size || now.side !== x.side) return { ...base, status: 'skipped', note: 'changed since it was shown, nothing sent' };
    if (resultUnknown(now)) return { ...base, status: 'skipped', note: 'result unknown, not sent again' };
    try {
      close(x.symbol, x.part, x.freed, x.fee);
      return { ...base, status: 'closed' };
    } catch (err) {
      if (err instanceof UnknownOutcome) {
        unknownIds.add(x.id);
        return { ...base, status: 'unknown', note: err.message };
      }
      return { ...base, status: 'refused', note: err instanceof Error ? err.message : 'refused' };
    }
  });
}

export function flattenPlan(positions: readonly Position[], close: Closer = demoClose): Plan | null {
  if (!positions.length) return null;
  const held = positions.filter((p) => resultUnknown(p));
  const shown = positions
    .filter((p) => !resultUnknown(p))
    .map((p) => {
      const size = n(p.size);
      const worst = worstFor(p.side, n(p.markPrice), true);
      return {
        id: positionId(p),
        symbol: p.symbol,
        side: p.side,
        size: p.size,
        part: 'all' as const,
        key: closeKeyOf(p, 'all'),
        label: `${coinName(p.coin)} ${p.side}`,
        coin: p.coin,
        worst,
        freed: n(p.margin),
        fee: feeOn(times(size, worst), 'perp') ?? 0n,
      };
    });
  const freed = shown.reduce((sum, x) => sum + x.freed, 0n);
  const fees = shown.reduce((sum, x) => sum + x.fee, 0n);
  const count = `${shown.length} position${shown.length === 1 ? '' : 's'}`;
  return {
    title: `Close all ${count}`,
    from: { label: 'You close', value: count },
    to: { label: 'You keep', value: held.length ? `${held.length} with an unknown result` : 'nothing open' },
    price: null,
    lines: [
      ...shown.map((x) => ({
        label: `${x.label} ${num.coin(x.size)} ${x.coin}`,
        value: `worst about ${num.price(str(x.worst))} · frees ${usdc(x.freed)}, ${ESTIMATE}`,
      })),
      ...held.map((p) => ({
        label: `${coinName(p.coin)} ${p.side} ${num.coin(p.size)} ${p.coin}`,
        value: 'Result unknown, not sent again',
        tone: 'warn' as const,
      })),
      { label: 'Safety', value: 'each order can only shrink a position' },
      { label: 'Fee, at most', value: `${usdc(fees)}, ${ESTIMATE}` },
    ],
    changes: [
      {
        label: 'Free in Futures',
        before: num.price(getWorld().cash.futures),
        after: `about ${num.price(str(futuresAfterClose(freed, fees)))} USDC, ${ESTIMATE}`,
      },
    ],
    cta: `Close all ${count}`,
    danger: true,
    problem: shown.length ? null : 'Every open position has an unknown result. Nothing is sent again.',
    done: { title: `Closed all ${count}`, sub: `About ${usdc(freed - fees)} freed in Futures, ${ESTIMATE}` },
    about: aboutOf(shown),
    commit: () => sendCloses(close, shown),
  };
}

const LEVERAGE: Record<string, readonly [string, string]> = { BTC: ['1', '50'], ETH: ['1', '50'] };
const leverageRange = (coin: string) => LEVERAGE[coin] ?? (['1', '20'] as const);

function perpPlan(spec: PerpSpec, close: Closer = demoClose): Plan | null {
  const c = coinOf(spec.coin);
  if (!c || !c.perp) return null;
  const w = getWorld();
  const name = c.name;
  const p = w.positions.find((x) => x.symbol === c.perp) ?? null;
  const sizeText = normalizeAmountToken(spec.size);
  const size = sizeText ? n(sizeText) : 0n;
  const [low, high] = leverageRange(spec.coin);
  const levOk = /^\d+(\.\d+)?$/.test(spec.leverage.trim()) && n(spec.leverage) >= n(low) && n(spec.leverage) <= n(high);
  const lev = levOk ? n(spec.leverage) : ONE;
  const limitText = spec.type === 'limit' && spec.price ? normalizeAmountToken(spec.price) : null;
  const buying = spec.side === 'buy';
  const want: 'long' | 'short' = buying ? 'long' : 'short';
  const held = p ? n(p.size) : 0n;
  const opposite = p !== null && p.side !== want;
  const effect = !p ? 'open' : !opposite ? 'add' : size < held ? 'reduce' : size === held ? 'close' : 'flip';
  const mark = n(c.last);
  const worst = spec.type === 'limit' ? (limitText ? n(limitText) : mark) : worstFor(want, mark, false);
  const notional = times(size, worst);
  const opening = effect === 'open' || effect === 'add' ? size : effect === 'flip' ? size - held : 0n;
  const margin = ratio(times(opening, worst), lev) ?? 0n;
  const fee = feeOn(notional, 'perp');
  const after = effect === 'open' || effect === 'add' ? held + size : effect === 'flip' ? size - held : held - size;
  const afterSide = effect === 'flip' || effect === 'open' ? want : (p?.side ?? want);
  const entry = effect === 'add' && p ? (ratio(times(held, n(p.entryPrice)) + times(size, worst), held + size) ?? worst) : worst;
  const totalMargin = effect === 'add' && p ? n(p.margin) + margin : margin;
  const cushion = after > 0n ? (ratio(totalMargin, after) ?? 0n) : 0n;
  const liq = afterSide === 'long' ? entry - cushion + times(entry, MAINTENANCE) : entry + cushion - times(entry, MAINTENANCE);
  const coinsOf = (v: Scaled) => coins(v, spec.coin);
  const part: 'half' | 'all' = effect === 'close' ? 'all' : 'half';
  const sendable = effect === 'close' || (effect === 'reduce' && size * 2n === held);
  const problem =
    !sizeText || size <= 0n
      ? spec.size.trim() === ''
        ? 'Type a size first.'
        : 'That size isn’t clear. Type it like 0.25.'
      : !levOk
        ? `Leverage on ${name} goes from ${low}× to ${high}× in this demo market.`
        : spec.type === 'limit' && !limitText
          ? 'Type a clear limit price.'
          : spec.reduceOnly && !opposite
            ? `Reduce-only needs an open ${name} ${buying ? 'short' : 'long'} to shrink.`
            : spec.reduceOnly && size > held
              ? `Reduce-only can’t be more than your ${name} ${p!.side} (${coinsOf(held)}). That would flip it.`
              : p && opposite && resultUnknown(p)
                ? `Result unknown for your ${name} ${p.side}, not sent again.`
                : sendable
                  ? null
                  : 'The trial sends a futures order only when it closes all or half of a position. This one is shown for review only.';
  const freed = p ? (part === 'all' ? n(p.margin) : n(p.margin) / 2n) : 0n;
  const result = p ? (part === 'all' ? n(p.unrealisedPnl) : n(p.unrealisedPnl) / 2n) : 0n;
  const lines: Line[] = [
    { label: 'Order', value: `${spec.type === 'market' ? 'Market' : 'Limit'} · ${num.coin(str(lev))}×` },
    spec.type === 'market'
      ? { label: 'Worst price', value: `${num.price(str(worst))}, ${ESTIMATE}` }
      : { label: 'Limit price', value: num.price(str(worst)) },
    {
      label: 'Margin, estimate',
      value: opening > 0n ? `${usdc(margin)}, ${ESTIMATE}` : 'none, this only shrinks your position',
    },
    fee === null ? NO_FEE : { label: 'Fee, estimate', value: `${usdc(fee)}, ${ESTIMATE}` },
    {
      label: 'Liquidation, estimate',
      value:
        after <= 0n
          ? 'nothing left open'
          : effect === 'reduce'
            ? 'about the same as now'
            : `about ${num.price(str(liq > 0n ? liq : 0n))}, ${ESTIMATE}`,
    },
  ];
  if (spec.reduceOnly) lines.push({ label: 'Reduce only', value: `yes, can only shrink your ${p?.side ?? 'position'}` });
  if (effect === 'flip')
    lines.push({ label: 'Flips your position', value: `your ${p!.side} becomes a ${coinsOf(after)} ${want}`, tone: 'warn' });
  else if (effect === 'reduce' || effect === 'close')
    lines.push({ label: 'Shrinks your position', value: effect === 'close' ? `closes your ${p!.side}` : `your ${p!.side} gets smaller` });
  const target =
    p && sendable
      ? [
          {
            id: positionId(p),
            symbol: p.symbol,
            side: p.side,
            size: p.size,
            label: `${name} ${p.side}`,
            key: closeKeyOf(p, part),
            part,
            freed,
            fee: fee ?? 0n,
          },
        ]
      : [];
  return {
    title: `${buying ? 'Buy' : 'Sell'} ${sizeText ? coinsOf(size) : spec.coin} futures${effect === 'flip' ? `, flipping your ${p!.side}` : ''}`,
    coin: spec.coin,
    from: { label: buying ? 'You buy' : 'You sell', value: sizeText ? coinsOf(size) : 'not set' },
    to: { label: 'Your position', value: after > 0n ? `${coinsOf(after)} ${afterSide}` : 'nothing open' },
    price: c.last,
    lines,
    changes: [
      {
        label: `${name} position`,
        before: p ? `${coinsOf(held)} ${p.side}` : 'none',
        after: after > 0n ? `${coinsOf(after)} ${afterSide}` : 'none',
      },
    ],
    cta: buying ? 'Buy' : 'Sell',
    danger: effect === 'flip',
    problem,
    done: {
      title: `Closed ${part} of your ${name} ${p?.side ?? 'position'}`,
      sub: `Result about ${num.moneyChange(str(result))}, ${ESTIMATE}`,
    },
    about: aboutOf(target),
    commit: () => sendCloses(close, target),
  };
}
