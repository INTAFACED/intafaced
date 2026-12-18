export type TierBoardInput = {
  readonly hop: number;
  readonly rate: string;
};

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
