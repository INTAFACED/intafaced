import { dec, str, type Scaled } from '../../../data/decimal';

/** What a link says: which trade it points at, and how that trade stood when it was shared. Nothing in it is shown as a fact. */
export interface Claim {
  readonly venue: string;
  readonly owner: string;
  readonly market: string;
  readonly side: 'long' | 'short';
  readonly openedAt: number;
  readonly size: string;
  readonly entry: string;
  readonly exit: string | null;
}

const VERSION = 1;
const LONGEST = 1_200;
const DIGITS = 8;

/** An average price as a link holds it: its first eight digits, half up. */
export function shortPrice(price: Scaled): string {
  const drop = price.toString().length - DIGITS;
  if (drop <= 0) return str(price);
  const unit = 10n ** BigInt(drop);
  return str(((price + unit / 2n) / unit) * unit);
}

export function pack(claim: Claim): string {
  const { venue, owner, market, side, openedAt, size, entry, exit } = claim;
  const bytes = new TextEncoder().encode(JSON.stringify([VERSION, venue, owner, market, side, openedAt, size, entry, exit]));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= 80;
const isAmount = (value: unknown): value is string => {
  if (!isText(value)) return false;
  const amount = dec(value);
  return amount !== null && amount > 0n && str(amount) === value;
};

/** Null for anything but a code that `pack` wrote. */
export function unpack(code: string): Claim | null {
  if (code === '' || code.length > LONGEST || !/^[\w-]+$/.test(code)) return null;
  let parts: unknown;
  try {
    const bytes = Uint8Array.from(atob(code.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
    parts = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  if (!Array.isArray(parts) || parts.length !== 9 || parts[0] !== VERSION) return null;
  const [, venue, owner, market, side, openedAt, size, entry, exit] = parts as unknown[];
  if (!isText(venue) || !isText(market) || typeof owner !== 'string' || !/^0x[0-9a-f]{40}$/.test(owner)) return null;
  if ((side !== 'long' && side !== 'short') || typeof openedAt !== 'number' || !Number.isSafeInteger(openedAt) || openedAt <= 0)
    return null;
  if (!isAmount(size) || !isAmount(entry) || (exit !== null && !isAmount(exit))) return null;
  const claim: Claim = { venue, owner, market, side, openedAt, size, entry, exit };
  return pack(claim) === code ? claim : null;
}
