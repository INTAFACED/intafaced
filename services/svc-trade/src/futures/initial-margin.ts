import { div, formatAmount, mul, parseAmount, type Amount } from '@intafaced/ledger-client';

export function resolveMaxLeverage(configured?: Amount | null): Amount | null {
  return configured != null && configured > 0n ? configured : null;
}

export function parseConfiguredMaxLeverage(raw: string): Amount | null {
  const s = raw.trim();
  if (s === '') return null;
  const n = parseAmount(s);
  if (n <= 0n) {
    throw new Error('TRADE_FUTURES_MAX_LEVERAGE must be a positive decimal or empty');
  }
  return n;
}

export const LEVERAGE_INVALID = 'trade.leverage_invalid';
export const LEVERAGE_TOO_HIGH = 'trade.leverage_too_high';
export const LEVERAGE_CAP_UNSET = 'trade.leverage_cap_unset';

export type LeverageRefusalCode = typeof LEVERAGE_INVALID | typeof LEVERAGE_TOO_HIGH;

export interface LeverageCheck {
  readonly ok: boolean;
  readonly reason?: string;
  readonly code?: LeverageRefusalCode;
}

export function checkLeverage(leverage: Amount, maximum: Amount): LeverageCheck {
  if (leverage <= 0n) {
    return { ok: false, code: LEVERAGE_INVALID, reason: `leverage must be greater than zero, got ${formatAmount(leverage)}` };
  }
  if (leverage > maximum) {
    return {
      ok: false,
      code: LEVERAGE_TOO_HIGH,
      reason: `leverage ${formatAmount(leverage)}x exceeds the maximum of ${formatAmount(maximum)}x on this deployment`,
    };
  }
  return { ok: true };
}

export function initialMargin(input: { size: Amount; entryPrice: Amount; leverage: Amount }): Amount {
  if (input.size <= 0n) throw new Error('size must be positive');
  if (input.entryPrice <= 0n) throw new Error('entryPrice must be positive');
  if (input.leverage <= 0n) throw new Error('leverage must be positive');
  const margin = div(mul(input.size, input.entryPrice, 'ceil'), input.leverage, 'ceil');
  if (margin <= 0n) throw new Error('initial margin rounds to zero — raise size/price or lower leverage');
  return margin;
}

export const LEVERAGE_STEP = 10n ** 16n;
