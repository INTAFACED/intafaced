import { div, formatAmount, mul, parseAmount } from '@intafaced/money-math';
import { collateralPar, wholeTotal, type PartId, type Standing } from './standing';
import type { MoneyView } from './portfolio-source';
import type { VenueRow } from './where-it-sits';

export interface DeskHolding {
  key: string;
  asset: string;
  shown: string;
  perp: boolean;
  vault: string | null;
  priceUsd: string | null;
  changeRatio: string | null;
  wallet: string | null;
  free: string | null;
  locked: string | null;
  spending: string | null;
  withdrawable: string | null;
  valueUsd: string | null;
  lockedUsd: string | null;
  share: string | null;
  places: PartId[];
}

export interface DeskHoldings {
  rows: DeskHolding[];
  lockedUsd: string | null;
  withdrawableUsd: Partial<Record<'wallet' | 'venue' | 'partner', string | null>>;
}

const positive = (amount: string | null | undefined): amount is string => {
  if (!amount) return false;
  try {
    return parseAmount(amount) > 0n;
  } catch {
    return false;
  }
};

const plus = (a: string | null, b: string): string => (a === null ? b : formatAmount(parseAmount(a) + parseAmount(b)));
const valueOf = (amount: string, price: string | null): string | null =>
  price === null ? null : formatAmount(mul(parseAmount(amount), parseAmount(price), 'half-up'));

function blank(key: string, asset: string, vault: string | null): DeskHolding {
  const par = collateralPar(asset);
  return {
    key,
    asset,
    shown: par ?? asset,
    perp: par !== null,
    vault,
    priceUsd: null,
    changeRatio: null,
    wallet: null,
    free: null,
    locked: null,
    spending: null,
    withdrawable: null,
    valueUsd: null,
    lockedUsd: null,
    share: null,
    places: [],
  };
}

/**
 * `homeChain`: the venue's network. The records page reads only that one, so a coin held on another gets no link to it.
 * `whole`: the total every share is part of; null when some of it went unread.
 */
export function deskHoldings(
  standing: Standing,
  venueRows: readonly VenueRow[] | null,
  valuation: MoneyView | null,
  homeChain?: number,
  whole: string | null = wholeTotal(standing),
): DeskHoldings {
  const byKey = new Map<string, DeskHolding>();
  const total = whole === null ? null : parseAmount(whole);
  const venueByAsset = new Map((venueRows ?? []).map((row) => [row.asset, row]));
  const withdrawableUsd: DeskHoldings['withdrawableUsd'] = {};
  for (const part of standing.parts) {
    if (part.id === 'moving' || part.state !== 'read') continue;
    let ready: string | null = '0';
    for (const row of part.rows) {
      const vault = row.key?.startsWith('vault:') ? row.key.slice('vault:'.length) : null;
      const key = vault ? `${row.asset} ${vault}` : row.asset;
      const held = byKey.get(key) ?? blank(key, row.asset, vault);
      held.priceUsd = held.priceUsd ?? row.priceUsd;
      const recorded = part.id !== 'wallet' || homeChain === undefined || !row.key || row.key.startsWith(`${homeChain}:`);
      if (recorded && !held.places.includes(part.id)) held.places.push(part.id);
      if (row.valueUsd !== null) held.valueUsd = plus(held.valueUsd, row.valueUsd);
      if (part.id === 'wallet') held.wallet = plus(held.wallet, row.amount);
      if (part.id === 'partner') held.spending = plus(held.spending, row.amount);
      const venue = part.id === 'venue' && !vault ? venueByAsset.get(row.asset) : undefined;
      if (venue) {
        held.free = venue.free;
        held.locked = venue.locked;
        held.withdrawable = venue.withdrawable;
      } else if (part.id === 'venue' && !vault) held.free = plus(held.free, row.amount);
      byKey.set(key, held);
      const out = part.id === 'venue' ? (vault ? null : (venue?.withdrawable ?? row.amount)) : row.amount;
      if (out !== null && positive(out) && ready !== null) {
        const value = valueOf(out, row.priceUsd);
        ready = value === null ? null : plus(ready, value);
      }
    }
    const nothingKnown = part.elsewhere.length > 0 && !positive(ready) && ready !== null;
    if (part.missing.length === 0 && !nothingKnown) withdrawableUsd[part.id] = ready;
  }
  let lockedUsd: string | null = '0';
  const changes = new Map((valuation?.rows ?? []).map((row) => [row.asset.toUpperCase(), row.changeRatio]));
  const rows = [...byKey.values()].map((held) => {
    if (positive(held.locked)) {
      held.lockedUsd = valueOf(held.locked, held.priceUsd);
      lockedUsd = held.lockedUsd === null || lockedUsd === null ? null : plus(lockedUsd, held.lockedUsd);
    }
    held.changeRatio = held.perp ? null : (changes.get(held.asset.toUpperCase()) ?? null);
    held.share =
      held.valueUsd !== null && total !== null && total > 0n ? formatAmount(div(parseAmount(held.valueUsd), total, 'half-up')) : null;
    return held;
  });
  rows.sort((a, b) => {
    const x = a.valueUsd === null ? null : parseAmount(a.valueUsd);
    const y = b.valueUsd === null ? null : parseAmount(b.valueUsd);
    if (x === null || y === null) return x === y ? a.key.localeCompare(b.key) : x === null ? 1 : -1;
    return x === y ? a.key.localeCompare(b.key) : x > y ? -1 : 1;
  });
  return { rows, lockedUsd, withdrawableUsd };
}
