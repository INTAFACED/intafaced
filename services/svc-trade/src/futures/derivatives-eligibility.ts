import type { Sql } from 'postgres';

export const ELIGIBILITY_TIERS = ['none', 'basic', 'full', 'institutional'] as const;
export type EligibilityTier = (typeof ELIGIBILITY_TIERS)[number];
const TIER_RANK: Record<EligibilityTier, number> = { none: 0, basic: 1, full: 2, institutional: 3 };

const IDENTITY_LEVEL_INSUFFICIENT = 'trade.identity_level_insufficient' as const;
const IDENTITY_LEVEL_UNAVAILABLE = 'trade.identity_level_unavailable' as const;
const IDENTITY_LEVEL_UNSET = 'trade.identity_level_unset' as const;

export type EligibilityRefusalCode = typeof IDENTITY_LEVEL_INSUFFICIENT | typeof IDENTITY_LEVEL_UNAVAILABLE | typeof IDENTITY_LEVEL_UNSET;

export interface EligibilityQuestion {
  readonly id: string;
  readonly prompt: string;
  readonly options: readonly { readonly id: string; readonly text: string }[];
  readonly correctOptionId: string;
}

export interface EligibilityRules {
  readonly version: number;
  readonly questions: readonly EligibilityQuestion[];
  readonly passMark: number;
  readonly minKycTier: EligibilityTier;
  readonly createdAt: Date;
}

export interface EligibilityStore {
  currentRules(): Promise<EligibilityRules | null>;
}

export class EligibilityError extends Error {
  readonly status: number;

  constructor(
    readonly code: EligibilityRefusalCode,
    message: string,
    readonly detail: Readonly<Record<string, unknown>> = {},
    status?: number,
  ) {
    super(message);
    this.name = 'EligibilityError';
    this.status = status ?? 403;
  }
}

export function validateEligibilityRules(input: {
  questions: readonly EligibilityQuestion[];
  passMark: number;
  minKycTier: string;
}): { ok: true } | { ok: false; reason: string } {
  if (!Array.isArray(input.questions) || input.questions.length < 1) return { ok: false, reason: 'at least one question is required' };
  const questionIds = new Set<string>();
  for (const q of input.questions) {
    if (!q.id.trim() || !q.prompt.trim()) return { ok: false, reason: 'every question needs an id and a prompt' };
    if (questionIds.has(q.id)) return { ok: false, reason: `duplicate question id ${q.id}` };
    questionIds.add(q.id);
    if (q.options.length < 2) return { ok: false, reason: `question ${q.id} needs at least two options` };
    const optionIds = new Set<string>();
    for (const o of q.options) {
      if (!o.id.trim() || !o.text.trim()) return { ok: false, reason: `question ${q.id} has a blank option` };
      if (optionIds.has(o.id)) return { ok: false, reason: `question ${q.id} repeats option id ${o.id}` };
      optionIds.add(o.id);
    }
    if (!optionIds.has(q.correctOptionId)) return { ok: false, reason: `question ${q.id} names a correct option it does not offer` };
  }
  if (!Number.isInteger(input.passMark) || input.passMark < 1 || input.passMark > input.questions.length) {
    return { ok: false, reason: 'passMark must be a whole number from 1 to the number of questions' };
  }
  if (!(ELIGIBILITY_TIERS as readonly string[]).includes(input.minKycTier)) {
    return { ok: false, reason: `minKycTier must be one of ${ELIGIBILITY_TIERS.join(', ')}` };
  }
  return { ok: true };
}

function tierMeets(tier: string, required: EligibilityTier): boolean {
  if (required === 'none') return true;
  if (!(tier in TIER_RANK)) return false;
  return TIER_RANK[tier as EligibilityTier] >= TIER_RANK[required];
}

export async function assertIdentityLevel(store: EligibilityStore, input: { userId: string; tier: string | null }): Promise<void> {
  const rules = await store.currentRules();
  if (!rules) {
    throw new EligibilityError(
      IDENTITY_LEVEL_UNSET,
      'The verification level for derivatives is not published, so positions cannot be opened.',
      {
        requiredTier: null,
      },
    );
  }
  const required = rules.minKycTier;
  if (required === 'none') return;
  if (input.tier == null) {
    throw new EligibilityError(IDENTITY_LEVEL_UNAVAILABLE, 'Your verification level could not be read, so positions cannot be opened.', {
      requiredTier: required,
    });
  }
  if (!tierMeets(input.tier, required)) {
    throw new EligibilityError(IDENTITY_LEVEL_INSUFFICIENT, 'Your verification level is below what derivatives need.', {
      requiredTier: required,
      currentTier: input.tier,
    });
  }
}

interface RulesRow {
  version: number;
  questions: EligibilityQuestion[];
  pass_mark: number;
  min_kyc_tier: EligibilityTier;
  created_at: Date;
}

export function sqlEligibilityStore(sql: Sql): EligibilityStore {
  return {
    async currentRules() {
      const [row] = await sql<RulesRow[]>`
        SELECT version::int AS version, questions, pass_mark, min_kyc_tier, created_at
          FROM trade.derivatives_eligibility_rules
         ORDER BY version DESC
         LIMIT 1`;
      return row
        ? {
            version: row.version,
            questions: row.questions,
            passMark: row.pass_mark,
            minKycTier: row.min_kyc_tier,
            createdAt: row.created_at,
          }
        : null;
    },
  };
}
