export const MARKETING_BAN_WORDS = ['audited', 'insured', 'guaranteed'] as const;

export type MarketingBanWord = (typeof MARKETING_BAN_WORDS)[number];

export const OWNER_SEAL_MARKER = 'OWNER-SEAL(§8.9)' as const;

export const OWNER_SEAL_RE = /OWNER-SEAL\s*\(\s*§?\s*8\.9\s*\)/i;

export interface MarketingLanguageHit {
  readonly word: MarketingBanWord;
  readonly reason: string;
}

export function hasOwnerSeal(text: string): boolean {
  return OWNER_SEAL_RE.test(text);
}

export function isHonestMarketingLanguageUse(line: string): boolean {
  const l = line.toLowerCase();

  if (/\baudited\s*:\s*false\b/.test(l)) return true;

  if (/\b(?:un|non)[- ]?(?:audited|insured|guaranteed)\b/.test(l)) return true;

  if (
    /\b(?:not|never|no)\s+(?:a\s+|be\s+|been\s+|an?\s+)?(?:fully\s+|externally\s+|independently\s+)?(?:audited|insured|guaranteed)\b/.test(
      l,
    )
  ) {
    return true;
  }

  if (/^\s*audited\s*:/.test(line) && !/\baudited\s*:\s*true\b/i.test(line)) return true;

  return false;
}

export function findUnsealedMarketingClaims(line: string, previousLine = ''): MarketingLanguageHit[] {
  if (hasOwnerSeal(line) || hasOwnerSeal(previousLine)) return [];
  if (isHonestMarketingLanguageUse(line)) return [];

  const hits: MarketingLanguageHit[] = [];
  for (const word of MARKETING_BAN_WORDS) {
    const re = new RegExp(`\\b${word}\\b`, 'i');
    if (re.test(line)) {
      hits.push({
        word,
        reason: `DIRECTION §8.9 — "${word}" in product copy requires ${OWNER_SEAL_MARKER}`,
      });
    }
  }
  return hits;
}

export function assertMarketingLanguageAllowed(
  line: string,
  previousLine = '',
):
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: 'refuse.marketing_language_unsealed';
      readonly reason: string;
      readonly words: readonly MarketingBanWord[];
    } {
  const hits = findUnsealedMarketingClaims(line, previousLine);
  if (hits.length === 0) return { ok: true };
  return {
    ok: false,
    code: 'refuse.marketing_language_unsealed',
    reason: hits.map((h) => h.reason).join('; '),
    words: hits.map((h) => h.word),
  };
}
