import { STAKE_TIERS, type StakeTier } from './economics/staking.js';

const STAKING_ASSET_UNPUBLISHED = 'staking_asset_unpublished' as const;
const STAKE_MINIMUM_UNPUBLISHED = 'stake_minimum_unpublished' as const;

export interface PublishedStakeTier {
  readonly name: StakeTier;
  readonly label: string;
  readonly lockDays: number;
  readonly multiplierBps: number;
  readonly minimumStake: null;
  readonly minimumStakeReason: typeof STAKE_MINIMUM_UNPUBLISHED;
}

export type StakingAssetPublication =
  | { readonly assetId: string; readonly published: true }
  | { readonly assetId: null; readonly published: false; readonly reason: typeof STAKING_ASSET_UNPUBLISHED };

const TIER_ORDER: readonly StakeTier[] = ['flex', 'm3', 'm12'];

export function publishedStakeTiers(): PublishedStakeTier[] {
  return TIER_ORDER.map((name) => {
    const spec = STAKE_TIERS[name];
    return {
      name,
      label: spec.label,
      lockDays: spec.lockDays,
      multiplierBps: spec.multiplierBps,
      minimumStake: null,
      minimumStakeReason: STAKE_MINIMUM_UNPUBLISHED,
    };
  });
}

export function stakingAssetPublication(source: NodeJS.ProcessEnv = process.env): StakingAssetPublication {
  const raw = source.TOKEN_ASSET_ID;
  if (typeof raw !== 'string') {
    return { assetId: null, published: false, reason: STAKING_ASSET_UNPUBLISHED };
  }
  const assetId = raw.trim();
  if (assetId.length === 0) {
    return { assetId: null, published: false, reason: STAKING_ASSET_UNPUBLISHED };
  }
  return { assetId, published: true };
}
