import type {
  ClaimRow,
  PaperSettings,
  RunCounts,
  RunHistoryPage,
  RunKind,
  RunListPage,
  StoredPaperRun,
  StoredRun,
  StoredRunResult,
} from './types.js';

export interface BeginRun {
  readonly userId: string | null;
  readonly idempotencyKey: string;
  readonly kind: RunKind;
  readonly strategyId: string | null;
  readonly strategyVersion: number | null;
  readonly paper?: PaperSettings;
}

export interface FinishRun {
  readonly id: string;
  readonly userId: string | null;
  readonly outcome: string;
  readonly stored: StoredRunResult;
}

export interface ClaimInput {
  readonly id: string;
  readonly runId: string;
  readonly userId: string;
  readonly idempotencyKey: string;
  readonly pnl: string;
  readonly environment: ClaimRow['environment'];
  readonly kind: ClaimRow['kind'];
  readonly claimLabel: ClaimRow['claimLabel'];
}

export interface RunRepository {
  replay(userId: string | null, idempotencyKey: string): Promise<StoredRun | null>;
  begin(input: BeginRun): Promise<StoredRun>;
  letGo(id: string): Promise<void>;
  endLost(): Promise<number>;
  finish(input: FinishRun): Promise<StoredRun>;
  get(input: { readonly userId: string; readonly id: string }): Promise<StoredRun | null>;
  list(input: {
    readonly from: string | null;
    readonly to: string | null;
    readonly kind: RunKind | null;
    readonly userId: string | null;
    readonly limit: number;
    readonly cursor: string | null;
  }): Promise<RunListPage>;
  counts(input: { readonly from: string; readonly to: string }): Promise<RunCounts>;
  okKinds(input: { readonly userId: string }): Promise<{ readonly backtest: boolean; readonly sandbox: boolean }>;
  claimOnce(input: ClaimInput): Promise<ClaimRow>;
  history(input: {
    readonly userId: string;
    readonly kind: RunKind;
    readonly keyPrefix: string;
    readonly limit: number;
    readonly cursor: string | null;
    readonly strategyId?: string | null;
  }): Promise<RunHistoryPage>;
  variantCount(input: {
    readonly userId: string;
    readonly strategyId: string;
    readonly symbol: string;
    readonly barSize: string;
    readonly keyPrefix: string;
  }): Promise<number>;
  setLabel(input: { readonly userId: string; readonly runId: string; readonly label: string }): Promise<{ readonly label: string }>;
  paperRuns(input: {
    readonly userId: string;
    readonly strategyId: string | null;
    readonly limit: number;
  }): Promise<readonly StoredPaperRun[]>;
  paperRun(input: { readonly userId: string; readonly id: string }): Promise<StoredPaperRun | null>;
}
