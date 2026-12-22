import { formatAmount, parseAmount } from '../../../../shared/money';
import type { DeskAsk } from '../../../../shared/desk-ask';
import { leverageTimes, onStep, type VenueMarket } from '../../venue-api';
import { valueOf } from '../desk/venue-desk';
import { priceStepOf } from '../perps/price-step';
import { centsUp } from './margin-short';
import { lossInCents } from './risk-strip';
import type { HeldNow, StopReads } from './stop-cover';
import { stopPastLiquidation } from './stop-past-liquidation';
import { exitPriceOf, exitResultAt } from './ticket-exits';
import { fillEstimate, type TicketFigures } from './ticket-figures';
import { nearestStep } from './ticket-size';
import { sizeBelowMinimum, sizingPrice } from './value-size';
import { exitWrongSide } from './venue-protect-logic';

export type AskedLevel = { in: 'price'; price: string } | { in: 'percent'; percent: string };
export type AskedTarget = AskedLevel | { in: 'r'; times: string };
export type AskedRisk = { in: 'dollars'; amount: string } | { in: 'share'; percent: string };

export interface AskedOrder {
  readonly side: 'buy' | 'sell' | null;
  readonly amount: { readonly in: 'dollars' | 'coins'; readonly amount: string } | null;
  readonly limit: string | null;
  readonly off?: { readonly percent: string; readonly toward: 'above' | 'below' };
  readonly risk?: AskedRisk;
  readonly stop?: AskedLevel;
  readonly target?: AskedTarget;
  readonly leverage?: number;
}

export interface OrderWorld {
  readonly market: VenueMarket;
  readonly figures: TicketFigures;
  readonly bound: Readonly<Record<'buy' | 'sell', string | null>>;
  readonly quotes: { readonly bid: string | null; readonly ask: string | null } | null;
  readonly equity: string | null;
  readonly connected: boolean;
  readonly leverageNow: number | null;
  readonly leverage: number | null;
  readonly stops: { readonly held: HeldNow; readonly reads: StopReads };
}

export type Part = 'amount' | 'risk' | 'stop' | 'target' | 'limit' | 'leverage';
export interface Fix {
  readonly part: Part;
  readonly text: string;
}
export type OrderRefusal =
  | { readonly why: 'price_unread' | 'equity_unread' | 'fees_unread' | 'fees_unpublished' | 'two_sides' | 'no_room' }
  | { readonly why: 'stop_missing'; readonly choices: readonly { readonly percent: number; readonly price: string }[] }
  | {
      readonly why: 'stop_side' | 'target_side' | 'waits_side';
      readonly side: 'buy' | 'sell';
      readonly price: string;
      readonly fix: Fix | null;
    }
  | { readonly why: 'only_closes'; readonly held: 'long' | 'short' }
  | { readonly why: 'too_close'; readonly distance: string; readonly fix: Fix | null }
  | { readonly why: 'liquidation'; readonly price: string; readonly fix: Fix | null }
  | { readonly why: 'smallest' | 'largest'; readonly size: string; readonly fix: Fix | null }
  | { readonly why: 'leverage_most'; readonly times: number; readonly fix: Fix | null }
  | { readonly why: 'off_step'; readonly step: string; readonly fix: Fix | null };

export interface ReadOrder {
  readonly side: 'buy' | 'sell';
  readonly type: 'limit' | 'market';
  readonly entry: string;
  readonly size: string | null;
  readonly value: string | null;
  readonly stop: { readonly price: string; readonly money: string | null } | null;
  readonly target: { readonly price: string; readonly money: string | null } | null;
  readonly worst: string | null;
  readonly liquidation: string | null;
  readonly neverLiquidated: boolean;
  readonly fee: string | null;
  readonly leverage: number | null;
  readonly leverageNow: number | null;
  readonly ask: Extract<DeskAsk, { kind: 'order' }>;
}
export type OrderReading = { readonly ok: true; readonly order: ReadOrder } | { readonly ok: false; readonly refused: OrderRefusal };

const HUNDRED = parseAmount('100');
const STOP_CHOICES = [1, 2, 3] as const;
const refuse = (refused: OrderRefusal): OrderReading => ({ ok: false, refused });
const cents = (value: string) => nearestStep(value, '0.01', 'down');
const isMore = (a: string, b: string) => parseAmount(a) > parseAmount(b);
const shareOf = (whole: string, percent: string) => formatAmount((parseAmount(whole) * parseAmount(percent)) / HUNDRED);

export function readOrder(asked: AskedOrder, world: OrderWorld): OrderReading {
  const read = readOnce(asked, world);
  if (read.ok || !('fix' in read.refused) || read.refused.fix === null) return read;
  const works = readOnce(withFix(asked, read.refused.fix), world);
  const settled = works.ok || ['stop_missing', 'equity_unread', 'fees_unread'].includes(works.refused.why);
  return settled ? read : refuse({ ...read.refused, fix: null });
}

function withFix(asked: AskedOrder, { part, text }: Fix): AskedOrder {
  if (part === 'limit') return { ...asked, limit: text, off: undefined };
  if (part === 'leverage') return { ...asked, leverage: Number(text) };
  if (part === 'risk') return { ...asked, risk: { in: 'dollars', amount: text } };
  if (part === 'amount') return { ...asked, amount: { in: asked.amount?.in ?? 'coins', amount: text } };
  return { ...asked, [part]: { in: 'price', price: text } };
}

function readOnce(asked: AskedOrder, world: OrderWorld): OrderReading {
  const { market, figures, quotes } = world;
  const now = market.mark.known ? market.mark.value : (quotes?.ask ?? quotes?.bid ?? null);
  if (now === null) return refuse({ why: 'price_unread' });
  const side = asked.side ?? sideOf(asked, asked.limit ?? now);
  if (side === null) return refuse({ why: 'two_sides' });
  const buys = side === 'buy';
  const stepAt = (price: string) => priceStepOf(market, price);
  const onTick = (price: string, how: 'down' | 'near') => nearestStep(price, stepAt(price), how);
  const away = (from: string, percent: string, above: boolean) => {
    const moved = formatAmount((parseAmount(from) * (above ? HUNDRED + parseAmount(percent) : HUNDRED - parseAmount(percent))) / HUNDRED);
    return isMore(moved, '0') ? onTick(moved, 'near') : null;
  };
  if (asked.off && (asked.off.toward === 'below') !== buys) return refuse({ why: 'waits_side', side, price: now, fix: null });
  const limit = asked.limit ?? (asked.off ? away(now, asked.off.percent, asked.off.toward === 'above') : null);
  const typed = [
    ['limit', asked.limit],
    ['stop', asked.stop?.in === 'price' ? asked.stop.price : null],
    ['target', asked.target?.in === 'price' ? asked.target.price : null],
  ] as const;
  for (const [part, price] of typed)
    if (price !== null && !onStep(price, stepAt(price)))
      return refuse({ why: 'off_step', step: stepAt(price), fix: { part, text: onTick(price, 'near') } });
  const most = market.maxLeverageBps === null ? null : leverageTimes(market.maxLeverageBps);
  if (asked.leverage && most !== null && asked.leverage > most)
    return refuse({ why: 'leverage_most', times: most, fix: { part: 'leverage', text: String(most) } });

  const type = limit === null ? 'market' : 'limit';
  const at = limit ?? world.bound[side];
  const entry = fillEstimate(side, at, quotes);
  if (at === null || entry === null) return refuse({ why: 'price_unread' });
  const placed = { on: side, type, price: at } as const;
  const basisOf = (amount: string) => figures.exitBasis({ ...placed, at: entry, amount });
  const stopIn = (percent: string) => {
    const found = exitPriceOf('stop_loss', { unit: 'percent', text: percent }, basisOf(''));
    return found.ok ? found.price : null;
  };
  const stop = asked.stop ? (asked.stop.in === 'price' ? asked.stop.price : stopIn(asked.stop.percent)) : null;
  if (asked.stop && stop === null) return refuse({ why: 'stop_side', side, price: entry, fix: null });
  if (asked.risk && stop === null)
    return refuse({
      why: 'stop_missing',
      choices: STOP_CHOICES.flatMap((percent) => {
        const price = stopIn(String(percent));
        const works = price !== null && readOnce({ ...asked, target: undefined, stop: { in: 'price', price } }, world);
        return price !== null && works && works.ok ? [{ percent, price }] : [];
      }),
    });
  const against = (kind: 'stop_loss' | 'take_profit', price: string) =>
    [now, entry].find((reference) => exitWrongSide(side, kind, price, reference));
  const stopAgainst = stop === null ? undefined : against('stop_loss', stop);
  if (stopAgainst !== undefined) {
    const price = stopIn('1');
    return refuse({ why: 'stop_side', side, price: stopAgainst, fix: price === null ? null : { part: 'stop', text: price } });
  }

  if (asked.risk?.in === 'share' && world.equity === null) return refuse({ why: 'equity_unread' });
  const risk = asked.risk && (asked.risk.in === 'dollars' ? asked.risk.amount : cents(shareOf(world.equity ?? '0', asked.risk.percent)));
  const sizeAt = sizingPrice(type, side, at, quotes?.bid ?? null);
  const sized = risk && stop !== null ? figures.riskSized({ ...placed, at, risk, stop: { unit: 'price', text: stop } }) : null;
  const bought =
    asked.amount?.in === 'dollars'
      ? figures.sizeOfValue({ on: side, at: sizeAt, value: asked.amount.amount, ask: quotes?.ask ?? null })
      : null;
  if (sized && !sized.ok) {
    if (sized.reason === 'stop_too_close')
      return refuse({ why: 'too_close', distance: sized.distance, fix: { part: 'stop', text: sized.nearest } });
    if (sized.reason === 'below_minimum')
      return refuse({ why: 'smallest', size: sized.minSize, fix: { part: 'risk', text: centsUp(sized.minLoss) } });
    if (sized.reason === 'fee_unread') return refuse({ why: 'fees_unread' });
    if (sized.reason !== 'fee_unpublished') return refuse({ why: 'price_unread' });
    if (world.connected) return refuse({ why: 'fees_unpublished' });
  }
  if (bought && !bought.ok && bought.reason === 'below_minimum')
    return refuse({ why: 'smallest', size: bought.minSize, fix: { part: 'amount', text: centsUp(bought.minValue) } });
  const coins = asked.amount?.in === 'coins' ? asked.amount.amount : null;
  if (coins !== null) {
    if (!onStep(coins, market.lotSize))
      return refuse({ why: 'off_step', step: market.lotSize, fix: { part: 'amount', text: nearestStep(coins, market.lotSize, 'down') } });
    const small = sizeBelowMinimum({
      size: coins,
      price: sizeAt,
      worthAt: entry,
      lot: market.lotSize,
      minNotional: market.minOrderNotional ?? null,
    });
    if (small) return refuse({ why: 'smallest', size: small.minSize, fix: { part: 'amount', text: small.minSize } });
  }
  const size = coins ?? (sized?.ok ? sized.size : bought?.ok ? bought.size : null);
  if (size !== null && (stop !== null || asked.target) && basisOf(size).size === '0')
    return refuse({ why: 'only_closes', held: buys ? 'short' : 'long' });

  const largest = size === null ? null : figures.largest({ on: side, type, at: sizeAt });
  if (size !== null && largest !== null && isMore(size, largest)) {
    if (!isMore(largest, '0')) return refuse({ why: 'no_room' });
    const scaled = (whole: string) => cents(formatAmount((parseAmount(whole) * parseAmount(largest)) / parseAmount(size)));
    const text = sized?.ok ? scaled(sized.lossAtStop) : bought ? cents(valueOf(largest, sizeAt) ?? '0') : largest;
    return refuse({ why: 'largest', size: largest, fix: isMore(text, '0') ? { part: sized ? 'risk' : 'amount', text } : null });
  }

  const summary = size === null ? null : figures.summary({ on: side, type, at: sizeAt, amount: size });
  const liquidation = summary && summary.liquidationGap === null ? (summary.liquidation ?? summary.liquidationOnAccount) : null;
  if (stop !== null && liquidation !== null && stopPastLiquidation({ side, stop, liquidation, reduceOnly: false })) {
    const inside = formatAmount((parseAmount(liquidation) * 9n + parseAmount(entry)) / 10n);
    return refuse({ why: 'liquidation', price: liquidation, fix: { part: 'stop', text: onTick(inside, 'near') } });
  }

  const basis = basisOf(size ?? '');
  const lossAt = stop === null ? null : exitResultAt(stop, basis);
  const target = targetOf(asked.target, { basis, unit: { ...basisOf('1'), size: '1' }, stop });
  if (asked.target && target === null) return refuse({ why: 'target_side', side, price: entry, fix: null });
  const targetAgainst = target === null ? undefined : against('take_profit', target);
  if (targetAgainst !== undefined) {
    const found = exitPriceOf('take_profit', { unit: 'percent', text: '2' }, basis);
    return refuse({ why: 'target_side', side, price: targetAgainst, fix: found.ok ? { part: 'target', text: found.price } : null });
  }

  return {
    ok: true,
    order: {
      side,
      type,
      entry,
      size,
      value: summary?.value ?? null,
      stop: stop === null ? null : { price: stop, money: lossAt?.afterFees ? lossAt.money : null },
      target: target === null ? null : { price: target, money: moneyAfterFees(target, basis) },
      worst: sized?.ok && risk ? lossInCents(sized.lossAtStop, risk) : null,
      liquidation,
      neverLiquidated: summary?.liquidationGap === 'none' || (liquidation !== null && !isMore(liquidation, '0')),
      fee: summary?.fee ?? null,
      leverage: world.leverage,
      leverageNow: world.leverageNow,
      ask: {
        kind: 'order',
        symbol: market.symbol,
        side,
        ...(coins !== null ? { size: coins } : {}),
        ...(asked.amount?.in === 'dollars' ? { value: asked.amount.amount } : {}),
        ...(limit !== null ? { price: limit } : {}),
        ...(risk ? { risk } : {}),
        ...(stop !== null ? { stop } : {}),
        ...(target !== null ? { target } : {}),
        ...(asked.leverage ? { leverage: asked.leverage } : {}),
      },
    },
  };
}

type Basis = Parameters<typeof exitResultAt>[1];
function moneyAfterFees(price: string, basis: Basis): string | null {
  const result = exitResultAt(price, basis);
  return result?.afterFees ? result.money : null;
}

function targetOf(asked: AskedTarget | undefined, at: { basis: Basis; unit: Basis; stop: string | null }): string | null {
  if (!asked) return null;
  if (asked.in === 'price') return asked.price;
  if (asked.in === 'percent') {
    const found = exitPriceOf('take_profit', { unit: 'percent', text: asked.percent }, at.basis);
    return found.ok ? found.price : null;
  }
  const basis = at.basis.size === '' ? at.unit : at.basis;
  const lost = at.stop === null ? null : (exitResultAt(at.stop, basis)?.money ?? null);
  if (lost === null || !lost.startsWith('-')) return null;
  const gain = formatAmount((parseAmount(lost.slice(1)) * parseAmount(asked.times)) / parseAmount('1'));
  const found = exitPriceOf('take_profit', { unit: 'money', text: gain }, basis);
  return found.ok ? found.price : null;
}

function sideOf({ stop, target }: AskedOrder, now: string): 'buy' | 'sell' | null {
  const stopAt = stop?.in === 'price' ? stop.price : null;
  const targetAt = target?.in === 'price' ? target.price : null;
  if (stopAt === null) return null;
  const buys = isMore(now, stopAt);
  if (!buys && !isMore(stopAt, now)) return null;
  if (targetAt !== null && isMore(targetAt, now) !== buys) return null;
  return targetAt === now ? null : buys ? 'buy' : 'sell';
}
