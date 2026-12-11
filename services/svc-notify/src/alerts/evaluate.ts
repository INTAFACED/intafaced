import { compareDecimalStrings, isValidPositivePrice, parseDecimalString } from './decimal.js';
import {
  ALERT_KIND_UNPUBLISHED,
  ALERT_PORTFOLIO_VIEW_UNPUBLISHED,
  ALERTS_WHALE_MARK_DARK,
  isCrossingCondition,
  type AlertEvalOutcome,
  type AlertSide,
  type MarkQuote,
  type PriceAlert,
  type UnpublishedAlertKind,
} from './types.js';

export function evaluatePortfolioAlert(): AlertEvalOutcome {
  return {
    kind: 'refuse',
    code: ALERT_PORTFOLIO_VIEW_UNPUBLISHED,
    detail: 'ledger portfolio view unpublished — notify holds no balance',
  };
}

export function evaluateUnpublishedKind(kind: UnpublishedAlertKind): AlertEvalOutcome {
  return {
    kind: 'refuse',
    code: ALERT_KIND_UNPUBLISHED,
    detail: `${kind} has no sourced series`,
  };
}

export function evaluateWhaleAlert(alert: PriceAlert, quote: MarkQuote): AlertEvalOutcome {
  if (alert.status !== 'active') {
    return { kind: 'refuse', code: 'alert.not_active', detail: `status=${alert.status}` };
  }
  if (!isValidPositivePrice(alert.targetPrice)) {
    return { kind: 'refuse', code: 'alert.invalid_price', detail: `target=${alert.targetPrice}` };
  }
  if (quote.kind === 'unavailable') {
    return {
      kind: 'refuse',
      code: ALERTS_WHALE_MARK_DARK,
      detail: quote.detail ?? quote.reason,
    };
  }
  const markParsed = parseDecimalString(quote.price);
  if (!markParsed.ok || markParsed.negative || (markParsed.int === '0' && markParsed.frac === '')) {
    return {
      kind: 'refuse',
      code: ALERTS_WHALE_MARK_DARK,
      detail: `flow not a positive decimal: ${quote.price}`,
    };
  }

  return judge(alert, quote.price);
}

function judge(alert: PriceAlert, mark: string): AlertEvalOutcome {
  const main = judgeMain(alert, mark);
  if (main.kind !== 'fire') return main;
  const allHold = alert.extras.every((extra) => {
    const c = compareDecimalStrings(mark, extra.targetPrice);
    return extra.condition === 'greater_than' ? c >= 0 : c <= 0;
  });
  return allHold ? main : { kind: 'hold', markPrice: mark, ...(main.side !== undefined ? { side: main.side } : {}) };
}

function judgeMain(alert: PriceAlert, mark: string): AlertEvalOutcome {
  const cmp = compareDecimalStrings(mark, alert.targetPrice);
  if (!isCrossingCondition(alert.condition)) {
    const crossed = alert.direction === 'above' ? cmp >= 0 : cmp <= 0;
    return { kind: crossed ? 'fire' : 'hold', markPrice: mark };
  }
  const side: AlertSide = cmp < 0 ? 'below' : 'at_or_above';
  const last = alert.lastSide;
  if (last === null || last === side) return { kind: 'hold', markPrice: mark, side };
  const fires = alert.condition === 'crossing' || (alert.condition === 'crossing_up' ? side === 'at_or_above' : side === 'below');
  return fires ? { kind: 'fire', markPrice: mark, side } : { kind: 'hold', markPrice: mark, side };
}

export function evaluatePriceAlert(alert: PriceAlert, quote: MarkQuote): AlertEvalOutcome {
  if (alert.status !== 'active') {
    return { kind: 'refuse', code: 'alert.not_active', detail: `status=${alert.status}` };
  }
  if (!isValidPositivePrice(alert.targetPrice)) {
    return { kind: 'refuse', code: 'alert.invalid_price', detail: `target=${alert.targetPrice}` };
  }
  if (quote.kind === 'unavailable') {
    return {
      kind: 'refuse',
      code: 'alert.price_unavailable',
      detail: quote.detail ?? quote.reason,
    };
  }
  const markParsed = parseDecimalString(quote.price);
  if (!markParsed.ok || markParsed.negative || (markParsed.int === '0' && markParsed.frac === '')) {
    return {
      kind: 'refuse',
      code: 'alert.price_unavailable',
      detail: `mark not a positive decimal: ${quote.price}`,
    };
  }

  return judge(alert, quote.price);
}
