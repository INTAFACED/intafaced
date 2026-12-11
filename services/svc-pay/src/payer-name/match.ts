const PAYER_NAME_MATCH_RULES = ['exact_normalised'] as const;
export type PayerNameMatchRule = (typeof PAYER_NAME_MATCH_RULES)[number];

export type PayerNameHoldReason = 'pay.payer_name_mismatch' | 'pay.payer_name_missing' | 'pay.name_match_rule_unset';

export type PayerNameVerdict = { readonly outcome: 'match' } | { readonly outcome: 'hold'; readonly reason: PayerNameHoldReason };

export const PAYER_NAME_MAX = 140;

const PAYER_NAME_RULE_ENV = 'PAY_PAYER_NAME_MATCH_RULE';

export function readPayerNameMatchRule(env: Record<string, string | undefined>): PayerNameMatchRule | null {
  const raw = env[PAYER_NAME_RULE_ENV]?.trim() ?? '';
  if (!raw) return null;
  if ((PAYER_NAME_MATCH_RULES as readonly string[]).includes(raw)) return raw as PayerNameMatchRule;
  throw new Error(
    `${PAYER_NAME_RULE_ENV} "${raw}" is not a rule this build has. Set one of: ${PAYER_NAME_MATCH_RULES.join(', ')}, or leave it blank.`,
  );
}

function normalisePayerName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLocaleLowerCase('en')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function givenPayerName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  // External: A control character is never part of a name (and Postgres text cannot hold NUL): refused, not cleaned up.
  if (/\p{Cc}/u.test(raw.replace(/[\t\n\r]/g, ' '))) return null;
  const name = raw.trim().replace(/\s+/g, ' ');
  if (!name || name.length > PAYER_NAME_MAX || !normalisePayerName(name)) return null;
  return name;
}

function checkPayerName(rule: PayerNameMatchRule | null, given: string | null, received: string | undefined): PayerNameVerdict {
  if (rule === null) return { outcome: 'hold', reason: 'pay.name_match_rule_unset' };
  const reported = received === undefined ? '' : normalisePayerName(received);
  const expected = given === null ? '' : normalisePayerName(given);
  if (!reported || !expected) return { outcome: 'hold', reason: 'pay.payer_name_missing' };
  return expected === reported ? { outcome: 'match' } : { outcome: 'hold', reason: 'pay.payer_name_mismatch' };
}

export function checkPayerNames(
  rule: PayerNameMatchRule | null,
  given: string | null,
  received: readonly (string | null)[],
): PayerNameVerdict {
  if (received.length === 0) return { outcome: 'match' };
  const holds = received
    .map((name) => checkPayerName(rule, given, name ?? undefined))
    .filter((v): v is Extract<PayerNameVerdict, { outcome: 'hold' }> => v.outcome === 'hold');
  if (holds.length === 0) return { outcome: 'match' };
  return holds.find((v) => v.reason === 'pay.payer_name_mismatch') ?? holds[0]!;
}
