import { parseAmount as amt } from '@intafaced/ledger-client';
import type { FuturesLadderPolicy } from './maintenance-ladder.js';
import type { LiquidationLadderDeps } from './liquidation-tick.js';

export const DEFAULT_FUTURES_LADDER_POLICY: FuturesLadderPolicy = {
  tiers: [
    { uptoDepthBps: 500, maintenanceBps: 50 },
    { uptoDepthBps: 2_000, maintenanceBps: 100 },
    { uptoDepthBps: 5_000, maintenanceBps: 250 },
    { uptoDepthBps: Number.MAX_SAFE_INTEGER, maintenanceBps: 500 },
  ],
  marginCallBps: 12_000,
  targetBps: 15_000,
  maxTrancheBps: 2_500,
};

export function deepFullCloseLadder(overrides: Partial<LiquidationLadderDeps> = {}): LiquidationLadderDeps {
  return {
    depth: {
      async depthNotional() {
        return amt('1000000');
      },
    },
    reducer: {
      async reduce() {
        throw new Error('unexpected partial reduce — test ladder maxTranche is full close');
      },
    },
    policy: { ...DEFAULT_FUTURES_LADDER_POLICY, maxTrancheBps: 10_000 },
    ...overrides,
  };
}
