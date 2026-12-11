export const TRADE_ERRORS_PATH = '/developers/errors' as const;

export type TradeErrorCause = 'fields' | 'tag' | 'posting_frozen' | 'settlement_pending';

/**
 * How a client should treat an error, the same scale for every catalogue (J-cex-spot-15 #2): `error`, the request
 * fails as sent and must change; `temporary`, the same request may succeed later; `uncertain`, the outcome is not
 * known, so read the state before sending again.
 */
export const ERROR_SEVERITIES = ['error', 'temporary', 'uncertain'] as const;
export type ErrorSeverity = (typeof ERROR_SEVERITIES)[number];

export const ERROR_CATEGORIES = ['request', 'authentication', 'signature', 'permission', 'account', 'platform'] as const;
export type ErrorCategory = (typeof ERROR_CATEGORIES)[number];

export interface TradeErrorEntry {
  readonly cause: TradeErrorCause;
  readonly code: string;
  readonly status: 400 | 503;
  readonly intafacedCode: string;
  readonly severity: ErrorSeverity;
  readonly category: ErrorCategory;
  readonly anchor: string;
}

const entry = (
  cause: TradeErrorCause,
  code: string,
  status: TradeErrorEntry['status'],
  intafacedCode: string,
  severity: ErrorSeverity,
  category: ErrorCategory,
): TradeErrorEntry => ({ cause, code, status, intafacedCode, severity, category, anchor: intafacedCode });

export const TRADE_ERROR_CATALOGUE: readonly TradeErrorEntry[] = [
  entry('fields', 'InvalidOrder', 400, 'trade.validation_failed', 'error', 'request'),
  entry('tag', 'InvalidOrder', 400, 'trade.invalid_tag', 'error', 'request'),
  entry('posting_frozen', 'OnMaintenance', 400, 'posting_frozen', 'temporary', 'platform'),
  entry('settlement_pending', 'ExchangeNotAvailable', 503, 'trade.settlement_pending', 'uncertain', 'platform'),
];

export function tradeErrorDocsLink(intafacedCode: string): string {
  return `${TRADE_ERRORS_PATH}#${intafacedCode}`;
}
