import type {
  QuantGateDecision,
  QuantOwnerCriterion,
  QuantPromoteOutput,
  QuantPromotionAuditRow,
  QuantStageRow,
} from '@intafaced/contracts';

export interface OwnerCriterionRow {
  readonly name: QuantOwnerCriterion;
  readonly value: string | null;
  readonly setAt: string;
  readonly toBoot?: boolean;
}

export interface VersionLifecycle {
  readonly stages: readonly QuantStageRow[];
  readonly decisions: readonly QuantGateDecision[];
}

export interface RecordPromotion {
  readonly key: string;
  readonly accountId: string;
  readonly strategyId: string;
  readonly strategyVersion: number;
  readonly actor: string;
  readonly decision: QuantGateDecision;
  readonly stage: QuantStageRow | null;
  readonly response: Omit<QuantPromoteOutput, 'lifecycle'>;
}

export interface LifecycleRepository {
  criteria(): Promise<readonly OwnerCriterionRow[]>;
  setCriterion(input: {
    readonly name: QuantOwnerCriterion;
    readonly value: string | null;
    readonly toBoot: boolean;
    readonly reason: string;
    readonly actor: string;
    readonly idempotencyKey: string;
  }): Promise<OwnerCriterionRow>;
  of(input: { readonly accountId: string; readonly strategyId: string; readonly strategyVersion: number }): Promise<VersionLifecycle>;
  replay(accountId: string, key: string): Promise<RecordPromotion['response'] | null>;
  record(input: RecordPromotion): Promise<RecordPromotion['response'] | null>;
  audit(limit: number): Promise<{ readonly rows: readonly QuantPromotionAuditRow[]; readonly total: number }>;
}
