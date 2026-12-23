import { parseAmount } from '../../../../shared/money';
import { canonicalDecimal, onStep, type OrderIntent, type SpotConditionalRequest } from '../../venue-api';
import { exitPriceOf, type ExitBasis, type ExitKind } from '../futures/ticket-exits';
import type { ExitEntry } from '../futures/ticket-draft';
import { nearestStep } from '../futures/ticket-size';
import { exitsClientId, gtdClientId, type DeskTif } from './venue-desk';

export interface SpotExits {
  readonly takeProfit: string;
  readonly stopLoss: string | null;
}

export type SpotExitProblem =
  | { readonly why: 'no_entry' | 'no_size' | 'no_stop' | 'under_fees' | 'past_zero' | 'not_number' | 'needs_take_profit' | 'needs_resting' }
  | { readonly why: 'off_step'; readonly step: string; readonly near: string }
  | { readonly why: 'wrong_side'; readonly price: string };

interface SpotExitsAsked {
  readonly entries: Readonly<Record<ExitKind, ExitEntry>>;
  readonly raw: Readonly<Record<ExitKind, string>>;
  readonly basis: ExitBasis;
  readonly dearestFill: string | null;
  readonly tif: DeskTif;
}

interface SpotExitsRead {
  readonly asked: boolean;
  readonly exits: SpotExits | null;
  readonly problems: Readonly<Partial<Record<ExitKind, SpotExitProblem>>>;
}

const KINDS = ['take_profit', 'stop_loss'] as const;
const isPrice = (text: string) => /^\d+(?:\.\d+)?$/.test(text) && /[1-9]/.test(text);

function priceOf(kind: ExitKind, { entries, basis, dearestFill }: SpotExitsAsked): { price: string } | { problem: SpotExitProblem } {
  const at = exitPriceOf(kind, entries[kind], basis);
  if (!at.ok) return { problem: { why: at.reason === 'blank' ? 'not_number' : at.reason } };
  if (!isPrice(at.price)) return { problem: { why: 'not_number' } };
  const step = basis.stepAt(at.price);
  if (!onStep(at.price, step)) return { problem: { why: 'off_step', step, near: nearestStep(at.price, step, 'near') } };
  const against = kind === 'take_profit' ? dearestFill : basis.entry;
  if (against === null || !isPrice(against)) return { problem: { why: 'no_entry' } };
  const apart = parseAmount(at.price) - parseAmount(against);
  if (kind === 'take_profit' ? apart <= 0n : apart >= 0n) return { problem: { why: 'wrong_side', price: against } };
  return { price: canonicalDecimal(at.price) };
}

export function spotExits(asked: SpotExitsAsked): SpotExitsRead {
  const typed = KINDS.filter((kind) => asked.entries[kind].text.trim() !== '' || asked.raw[kind].trim() !== '');
  if (typed.length === 0) return { asked: false, exits: null, problems: {} };
  const problems: Partial<Record<ExitKind, SpotExitProblem>> = {};
  const prices: Partial<Record<ExitKind, string>> = {};
  for (const kind of typed) {
    const read = priceOf(kind, asked);
    if ('problem' in read) problems[kind] = read.problem;
    else prices[kind] = read.price;
  }
  if (!typed.includes('take_profit')) problems.stop_loss ??= { why: 'needs_take_profit' };
  if (asked.tif !== 'GTC' && asked.tif !== 'IOC') problems[typed[0]!] ??= { why: 'needs_resting' };
  const takeProfit = prices.take_profit;
  const ready = takeProfit !== undefined && Object.keys(problems).length === 0;
  return { asked: true, exits: ready ? { takeProfit, stopLoss: prices.stop_loss ?? null } : null, problems };
}

export const exitsTerm = ({ takeProfit, stopLoss }: SpotExits): string => `exits:${takeProfit}:${stopLoss ?? ''}`;

export function engineOrder(order: OrderIntent, owner: string, terms: { exits: SpotExits } | { expireAt: string }): SpotConditionalRequest {
  const entry = { owner, symbol: order.symbol, side: order.side, quantity: order.amount, entryPrice: order.price };
  if ('expireAt' in terms)
    return { ...entry, kind: 'gtd', entryTif: 'GTC', expireAt: terms.expireAt, clientOrderId: gtdClientId(order.clientOrderKey) };
  const { takeProfit, stopLoss } = terms.exits;
  const own = {
    ...entry,
    entryTif: order.timeInForce === 'IOC' ? ('IOC' as const) : ('GTC' as const),
    clientOrderId: exitsClientId(order.clientOrderKey),
  };
  return stopLoss === null
    ? { ...own, kind: 'oto', closePrice: takeProfit }
    : { ...own, kind: 'bracket', takeProfitPrice: takeProfit, triggerPrice: stopLoss };
}
