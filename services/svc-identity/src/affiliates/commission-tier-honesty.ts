/**
 * Identity L3 — commission tier catalog honesty (no payout).
 *
 * Boards over an explicit tier list only. There is no production default
 * rate catalog (DEFAULT_ACCRUAL_TIERS was removed — DIRECTION §8).
 */

export type TierBoardInput = {
  readonly hop: number;
  readonly rate: string;
};

/** L3 — board over supplied tiers (never invents a default list). */
export function defaultTierCatalogBoardCard(tiers: readonly TierBoardInput[]): {
  readonly tiers: number;
  readonly minHop: number;
  readonly maxHop: number;
  readonly hasHop0: number;
} {
  if (tiers.length === 0) {
    return { tiers: 0, minHop: -1, maxHop: -1, hasHop0: 0 };
  }
  let minHop = tiers[0]!.hop;
  let maxHop = tiers[0]!.hop;
  let hasHop0 = 0;
  for (const t of tiers) {
    if (t.hop < minHop) minHop = t.hop;
    if (t.hop > maxHop) maxHop = t.hop;
    if (t.hop === 0) hasHop0 = 1;
  }
  return { tiers: tiers.length, minHop, maxHop, hasHop0 };
}
