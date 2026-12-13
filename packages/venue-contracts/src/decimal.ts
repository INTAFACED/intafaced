import { parseAmount, type Amount } from '@intafaced/ledger-client/money';

const UNSIGNED_DECIMAL = /^\d+(\.\d{1,18})?$/;

const SIGNED_DECIMAL = /^-?\d+(\.\d{1,18})?$/;

export class VenueDecimalError extends Error {
  constructor(
    readonly venueId: string,
    readonly field: string,
    message: string,
  ) {
    super(message);
    this.name = 'VenueDecimalError';
  }
}

function refuse(venueId: string, field: string, message: string): never {
  throw new VenueDecimalError(venueId, field, `${venueId}.${field}: ${message}`);
}

export function readDecimal(value: unknown, venueId: string, field: string): Amount {
  if (typeof value === 'number') {
    refuse(venueId, field, 'is a JSON number — a number cannot carry a price without losing digits (§27, Doctrine 5)');
  }
  if (typeof value !== 'string') {
    refuse(venueId, field, `is ${value === null ? 'null' : typeof value}, expected a decimal string`);
  }
  if (!UNSIGNED_DECIMAL.test(value)) {
    refuse(venueId, field, `"${value}" is not an unsigned decimal string with at most 18 places`);
  }
  return parseAmount(value);
}

export function readSignedDecimal(value: unknown, venueId: string, field: string): Amount {
  if (typeof value === 'number') {
    refuse(venueId, field, 'is a JSON number — a number cannot carry money without losing digits (§27, Doctrine 5)');
  }
  if (typeof value !== 'string') {
    refuse(venueId, field, `is ${value === null ? 'null' : typeof value}, expected a decimal string`);
  }
  if (!SIGNED_DECIMAL.test(value)) {
    refuse(venueId, field, `"${value}" is not a signed decimal string with at most 18 places`);
  }
  return parseAmount(value);
}

export function readOptionalDecimal(value: unknown, venueId: string, field: string): Amount | null {
  if (value === undefined || value === null) return null;
  return readDecimal(value, venueId, field);
}

export function readInteger(value: unknown, venueId: string, field: string): number {
  if (typeof value === 'string' && !/^-?\d+$/.test(value)) {
    refuse(venueId, field, `"${value}" is not an integer`);
  }
  const parsed = typeof value === 'string' ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isInteger(parsed)) {
    refuse(venueId, field, `is not an integer (got ${JSON.stringify(value)})`);
  }
  if (!Number.isSafeInteger(parsed)) {
    refuse(venueId, field, `${parsed} exceeds the safe integer range — a sequence past 2^53 cannot be compared reliably`);
  }
  return parsed;
}

export type PriceLevel = readonly [price: Amount, quantity: Amount];

export function readLevels(raw: unknown, side: 'bids' | 'asks', venueId: string): PriceLevel[] {
  if (!Array.isArray(raw)) refuse(venueId, side, 'is not an array');

  const levels: PriceLevel[] = [];

  for (const level of raw) {
    if (!Array.isArray(level) || level.length < 2) {
      refuse(venueId, side, 'contains a level that is not a [price, quantity] pair');
    }
    const price = readDecimal(level[0], venueId, `${side}.price`);
    const quantity = readDecimal(level[1], venueId, `${side}.quantity`);

    if (price <= 0n) refuse(venueId, side, `carries a non-positive price "${String(level[0])}"`);
    if (quantity === 0n) continue;

    levels.push([price, quantity]);
  }

  levels.sort((a, b) => {
    if (a[0] === b[0]) return 0;
    return side === 'bids' ? (a[0] > b[0] ? -1 : 1) : a[0] < b[0] ? -1 : 1;
  });

  return levels;
}
