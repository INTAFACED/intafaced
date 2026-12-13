import { createHash } from 'node:crypto';
import { formatAmount, type Amount, type Balance } from '@intafaced/ledger-client';
import { TIER_ORDER, type Principal } from '@intafaced/auth';
import { CopyError } from './errors.js';

const COPY_MIN_TIER_KEY = 'TRADE_COPY_MIN_TIER';

export type CopyTier = Exclude<Principal['tier'], 'none'>;

export function parseCopyMinTier(raw: string | null | undefined): CopyTier | null {
  const value = raw?.trim() ?? '';
  if (!value) return null;
  if (value === 'basic' || value === 'full' || value === 'institutional') return value;
  throw new Error(`${COPY_MIN_TIER_KEY} must be basic, full or institutional (got "${value}")`);
}

export function assertMayFollow(principal: Pick<Principal, 'tier' | 'sub_account'>, minTier: CopyTier | null): void {
  if (principal.sub_account) {
    throw new CopyError('A sub-account cannot follow a leader. Follow from the main account.', 'trade.copy_subaccount_refused');
  }
  if (minTier === null) {
    throw new CopyError('Copy trading is closed: the platform has not set the verification level for copying.', 'trade.copy_tier_unset');
  }
  if (TIER_ORDER[principal.tier] < TIER_ORDER[minTier]) {
    throw new CopyError(`Copy trading needs ${minTier} verification. Your account is at ${principal.tier}.`, 'trade.tier_insufficient');
  }
}

const REQUEST_KEY = /^[A-Za-z0-9:._-]{8,120}$/;

export function copyFollowIdFor(followerId: string, leaderId: string, clientRequestId: string): string {
  if (!REQUEST_KEY.test(clientRequestId)) {
    throw new CopyError('clientRequestId must be 8 to 120 letters, digits or : . _ -', 'trade.copy_envelope_invalid');
  }
  const hex = createHash('sha256').update(`copy.follow\0${followerId}\0${leaderId}\0${clientRequestId}`).digest('hex');
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function copyQuoteAsset(permittedMarkets: readonly string[]): string {
  const quotes = new Set(
    permittedMarkets.map((symbol) => {
      const quote = symbol.split(/[/-]/)[1]?.trim();
      if (!quote) throw new CopyError(`${symbol} is not a spot market`, 'trade.copy_envelope_invalid');
      return quote;
    }),
  );
  if (quotes.size !== 1) {
    throw new CopyError('Choose markets that settle in the same asset', 'trade.copy_market_quote_mixed');
  }
  return [...quotes][0]!;
}

export function freeSpotBalance(rows: readonly Balance[], asset: string): Amount {
  let free = 0n;
  for (const row of rows) {
    if (row.account.assetId === asset && row.account.kind === 'available') free += row.amount;
  }
  return free;
}

export function totalInAsset(rows: readonly Balance[], asset: string): Amount {
  let total = 0n;
  for (const row of rows) {
    if (row.account.assetId === asset && (row.account.kind === 'available' || row.account.kind === 'hold')) total += row.amount;
  }
  return total;
}

export function assertReserveFits(input: { amount: Amount; free: Amount; reservedElsewhere: Amount; asset: string }): void {
  const left = input.free > input.reservedElsewhere ? input.free - input.reservedElsewhere : 0n;
  if (input.amount > left) {
    throw new CopyError(
      `The amount for this copy is more than your free ${input.asset}: ${formatAmount(left)} ${input.asset} is free after your other copies.`,
      'trade.copy_reserve_exceeds_balance',
    );
  }
}
