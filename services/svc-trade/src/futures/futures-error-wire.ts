const OPERATOR_PROFIT_POT_CODES = ['trade.futures_unconfigured', 'trade.profit_source_unconfigured'] as const;

export type OperatorProfitPotCode = (typeof OPERATOR_PROFIT_POT_CODES)[number];

function isOperatorProfitPotCode(code: string): code is OperatorProfitPotCode {
  return (OPERATOR_PROFIT_POT_CODES as readonly string[]).includes(code);
}

export function presentFuturesErrorWire(err: { code: string; message: string; rung?: 'closing' | 'partial'; addMarginAllowed?: boolean }): {
  error: string;
  message: string;
  ccxtCode?: 'NotSupported';
  retry?: false;
  rung?: 'closing' | 'partial';
  addMarginAllowed?: boolean;
} {
  const body: {
    error: string;
    message: string;
    ccxtCode?: 'NotSupported';
    retry?: false;
    rung?: 'closing' | 'partial';
    addMarginAllowed?: boolean;
  } = { error: err.code, message: err.message };
  if (isOperatorProfitPotCode(err.code)) {
    body.ccxtCode = 'NotSupported';
    body.retry = false;
  }
  if (err.rung !== undefined) body.rung = err.rung;
  if (err.addMarginAllowed !== undefined) body.addMarginAllowed = err.addMarginAllowed;
  return body;
}

export function isRolledBackMarkRefusal(code: string): boolean {
  return code === 'trade.mark_missing' || code === 'trade.mark_unusable';
}

export function presentRolledBackRefusal(err: { code: string; message: string }): {
  error: string;
  message: string;
  committed: false;
} {
  return { error: err.code, message: err.message, committed: false };
}
