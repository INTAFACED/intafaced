import { div, formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import { GridError } from './errors.js';
import type { GridPolicy } from './policy.js';
import { REQUEST_KEY, sha256UuidV5 } from '../venue/venue-bot-runtime.js';

const DAY_MS = 86_400_000;
const HUNDREDTH = parseAmount('0.01');

export interface GridCreateInput {
  readonly clientRequestId: string;
  readonly symbol: string;
  readonly lowerPrice?: string | null;
  readonly upperPrice?: string | null;
  readonly gridCount?: number | null;
  readonly investment?: string | null;
}

function requireRequestKey(value: string, field: string): void {
  if (!REQUEST_KEY.test(value)) {
    throw new GridError(`${field} must be 8 to 120 letters, digits or : . _ -`, 'trade.grid_request_key_invalid');
  }
}

export function gridBotIdFor(userId: string, clientRequestId: string): string {
  requireRequestKey(clientRequestId, 'clientRequestId');
  return sha256UuidV5('bots.grid', userId, clientRequestId);
}

function tryParseAmount(raw: string): Amount | null {
  try {
    return parseAmount(raw);
  } catch {
    return null;
  }
}

function positiveAmount(raw: string | null | undefined, code: GridError['code'], label: string): Amount {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (value === '') throw new GridError(`${label} is required`, code, { field: label });
  const amount = tryParseAmount(value);
  if (amount === null) throw new GridError(`${label} must be a decimal number`, code, { field: label });
  if (amount <= 0n) throw new GridError(`${label} must be above zero`, code, { field: label });
  return amount;
}

export function checkGridFields(
  input: Pick<GridCreateInput, 'lowerPrice' | 'upperPrice' | 'gridCount' | 'investment'>,
  policy: Pick<GridPolicy, 'countRange'>,
): { lower: Amount; upper: Amount; investment: Amount; count: number } {
  const lower = positiveAmount(input.lowerPrice, 'trade.bots_grid_bounds_not_set', 'Lower price');
  const upper = positiveAmount(input.upperPrice, 'trade.bots_grid_bounds_not_set', 'Upper price');
  if (!(lower < upper)) throw new GridError('Lower price must be below upper price', 'trade.grid_bounds_inverted');
  const investment = positiveAmount(input.investment, 'trade.grid_investment_required', 'Investment');
  const count = input.gridCount;
  if (count === null || count === undefined) throw new GridError('Grids is required', 'trade.grid_count_required', { field: 'Grids' });
  const range = policy.countRange;
  if (!range) throw new GridError('The platform has not set how many grids a bot may use', 'trade.grid_count_range_not_set');
  if (!Number.isInteger(count) || count < range.min || count > range.max) {
    throw new GridError(`Grids must be from ${range.min} to ${range.max}`, 'trade.bots_grid_count_out_of_range', {
      field: 'Grids',
      min: String(range.min),
      max: String(range.max),
    });
  }
  return { lower, upper, investment, count };
}

export function assertBoundsInBand(bps: number | null, lower: Amount, upper: Amount, mark: Amount): void {
  if (bps === null) {
    throw new GridError('The platform has not set how far the bounds may be from the market price', 'trade.bots_grid_bounds_band_not_set');
  }
  const percent = formatAmount(div(parseAmount(String(bps)), parseAmount('100')));
  const floor = bps >= 10_000 ? 0n : (mark * BigInt(10_000 - bps)) / 10_000n;
  const ceiling = (mark * BigInt(10_000 + bps)) / 10_000n;
  const details = { maxDistancePercent: percent, mark: formatAmount(mark), min: formatAmount(floor), max: formatAmount(ceiling) };
  if (lower < floor) {
    throw new GridError(`Lower price must be within ${percent}% of the market price`, 'trade.bots_grid_bounds_out_of_band', {
      field: 'Lower price',
      ...details,
    });
  }
  if (upper > ceiling) {
    throw new GridError(`Upper price must be within ${percent}% of the market price`, 'trade.bots_grid_bounds_out_of_band', {
      field: 'Upper price',
      ...details,
    });
  }
}

export function gridApr(
  profit: Amount,
  invested: Amount,
  elapsedMs: number,
): { state: 'under_a_day'; percent: null } | { state: 'set'; percent: string } {
  if (elapsedMs < DAY_MS) return { state: 'under_a_day', percent: null };
  const num = profit * 100n * 100n * 365n * BigInt(DAY_MS);
  const den = invested * BigInt(Math.floor(elapsedMs));
  const hundredths = num / den - (num % den < 0n ? 1n : 0n);
  return { state: 'set', percent: formatAmount(hundredths * HUNDREDTH) };
}
