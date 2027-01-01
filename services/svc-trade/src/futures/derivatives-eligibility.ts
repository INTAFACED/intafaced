export const ELIGIBILITY_TIERS = ['none', 'basic', 'full', 'institutional'] as const;
export type EligibilityTier = (typeof ELIGIBILITY_TIERS)[number];

export interface EligibilityQuestion {
  readonly id: string;
  readonly prompt: string;
  readonly options: readonly { readonly id: string; readonly text: string }[];
  readonly correctOptionId: string;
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
