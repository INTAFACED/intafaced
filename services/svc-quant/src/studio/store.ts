/**
 * In-process strategy book, keyed by account.
 *
 * Process map kept for the quarantine unit test. The studio router does not
 * use it. Durable rows go through StrategyRepository (Postgres in the process
 * that has DATABASE_URL). This map is still not a money book.
 *
 * A blank account id is owner-unknown. Those rows are quarantined: no user
 * list, get, or clone returns them. Nothing on disk is loaded at boot, so the
 * quarantine count starts at 0.
 */

import type { QuantSignalRules } from '@intafaced/contracts';

export interface StudioRiskBlock {
  readonly maxDrawdown: string;
  readonly maxNotional: string;
  readonly kill: string;
}

export interface StudioBlock {
  readonly side: 'buy' | 'sell';
  readonly symbol: string;
  readonly qty: string;
}

export interface SavedStrategy {
  readonly id: string;
  readonly name: string;
  readonly language: 'javascript';
  readonly source: string;
  readonly cash: string;
  readonly blocks: StudioBlock[];
  /** Signal rules from the no-code builder; null for a strategy of order blocks. */
  readonly modules: QuantSignalRules | null;
  readonly risk: StudioRiskBlock;
  readonly environment: 'paper' | 'backtest' | 'shadow';
  readonly kind: 'paper' | 'simulated';
  readonly claimLabel: 'Paper — not live performance' | 'Historical simulation — not a forecast' | 'Shadow — not live performance';
  readonly live: false;
  readonly simulated: true;
}

/** Operator view. No source and no blocks — those are the strategy. */
export interface StrategyMetadata {
  readonly id: string;
  readonly accountId: string | null;
  readonly name: string;
  readonly language: 'javascript';
  readonly environment: SavedStrategy['environment'];
  readonly kind: SavedStrategy['kind'];
  readonly claimLabel: SavedStrategy['claimLabel'];
  readonly live: false;
  readonly simulated: true;
}

export interface StudioStore {
  save(accountId: string, strategy: SavedStrategy): SavedStrategy;
  get(accountId: string, id: string): SavedStrategy | undefined;
  list(accountId: string): readonly SavedStrategy[];
  replace(accountId: string, id: string, strategy: SavedStrategy): SavedStrategy | undefined;
  remove(accountId: string, id: string): boolean;
  listMetadata(): readonly StrategyMetadata[];
  quarantineCount(): number;
}
