export type RoutingDimension = 'geo' | 'method' | 'risk' | 'approvalRate' | 'geoScore';

export type RoutingScoreKey = 'approvalRate' | 'geoScore';

export type RoutingScoreBag = {
  readonly [K in RoutingScoreKey]?: string | number | null;
};

export interface RoutingInputs extends RoutingScoreBag {
  readonly geoCountry?: string | null;
  readonly method?: string | null;
  readonly riskBand?: string | null;
}

export interface RoutingInputPolicy {
  readonly required: readonly RoutingDimension[];
}

export type RoutingInputErrorCode = 'pay.routing_input_missing';

export class RoutingInputError extends Error {
  readonly code: RoutingInputErrorCode = 'pay.routing_input_missing';

  constructor(
    message: string,
    readonly missing: readonly RoutingDimension[],
    readonly detail?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'RoutingInputError';
  }
}

function present(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim().length > 0;
}

function presentScore(value: string | number | null | undefined): boolean {
  if (typeof value === 'number') return false;
  return present(value);
}

const SCORE_KEYS: readonly RoutingScoreKey[] = ['approvalRate', 'geoScore'];

function assertRoutingScoresRefuseBlank(inputs: RoutingInputs): void {
  const missing: RoutingDimension[] = [];
  for (const key of SCORE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(inputs, key)) continue;
    if (!presentScore(inputs[key])) missing.push(key);
  }
  if (missing.length === 0) return;
  throw new RoutingInputError(`Smart routing needs ${missing.join(', ')} but that data is missing — refuse rather than invent`, missing, {
    missing,
  });
}

function missingRoutingDimensions(policy: RoutingInputPolicy, inputs: RoutingInputs): RoutingDimension[] {
  const missing: RoutingDimension[] = [];
  for (const dim of policy.required) {
    if (dim === 'geo' && !present(inputs.geoCountry)) missing.push('geo');
    if (dim === 'method' && !present(inputs.method)) missing.push('method');
    if (dim === 'risk' && !present(inputs.riskBand)) missing.push('risk');
  }
  return missing;
}

export function assertRoutingInputsPresent(policy: RoutingInputPolicy, inputs: RoutingInputs): void {
  assertRoutingScoresRefuseBlank(inputs);
  const missing = missingRoutingDimensions(policy, inputs);
  if (missing.length === 0) return;
  throw new RoutingInputError(`Smart routing needs ${missing.join(', ')} but that data is missing — refuse rather than invent`, missing, {
    required: [...policy.required],
    missing,
  });
}

export const FORBIDDEN_ROUTING_SCORE_FIELDS = [
  'approvalRate',
  'approval_rate',
  'costBps',
  'cost_bps',
  'geoScore',
  'geo_score',
  'methodRank',
  'method_rank',
] as const;

export function assertNoInventedRoutingScores(decision: Record<string, unknown>): void {
  for (const key of FORBIDDEN_ROUTING_SCORE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(decision, key) && decision[key] !== undefined) {
      throw new Error(`pay.routing forbids invented field ${key}`);
    }
  }
}

export const APPROVAL_RATE_UNSET_SKIP = 'approval-rate-unset' as const;

export type ApprovalRateUnsetSkip = typeof APPROVAL_RATE_UNSET_SKIP;

const SUCCESS_RATE_SCALE = 1_000_000_000n;

export type OperatorDeclaredSuccessRate =
  { readonly ok: true; readonly scaled: bigint; readonly declared: string } | { readonly ok: false; readonly skip: ApprovalRateUnsetSkip };

export function readOperatorDeclaredSuccessRate(value: unknown): OperatorDeclaredSuccessRate {
  if (value === undefined || value === null) {
    return { ok: false, skip: APPROVAL_RATE_UNSET_SKIP };
  }
  if (typeof value !== 'string') {
    return { ok: false, skip: APPROVAL_RATE_UNSET_SKIP };
  }
  const declared = value.trim();
  if (declared.length === 0) {
    return { ok: false, skip: APPROVAL_RATE_UNSET_SKIP };
  }
  if (!/^(0|1)(\.\d{1,9})?$/.test(declared)) {
    return { ok: false, skip: APPROVAL_RATE_UNSET_SKIP };
  }
  const [whole, frac = ''] = declared.split('.');
  if (whole === '1') {
    if (/[1-9]/.test(frac)) {
      return { ok: false, skip: APPROVAL_RATE_UNSET_SKIP };
    }
    return { ok: true, scaled: SUCCESS_RATE_SCALE, declared };
  }
  const scaled = BigInt(frac.padEnd(9, '0'));
  if (scaled === 0n) {
    return { ok: false, skip: APPROVAL_RATE_UNSET_SKIP };
  }
  return { ok: true, scaled, declared };
}
