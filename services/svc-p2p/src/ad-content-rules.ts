import { P2P_RULE_CLASS } from '@intafaced/contracts/p2p-rule-class';

const LEADING_LETTER = /^\p{L}/u;
const TRAILING_LETTER = /\p{L}$/u;

export interface AdContentRule {
  readonly ruleClass: string;
  readonly pattern: RegExp;
}

export type AdContentRules = { status: 'absent' } | { status: 'invalid' } | { status: 'active'; rules: readonly AdContentRule[] };

const fold = (text: string) =>
  text
    .normalize('NFKC')
    .toLocaleLowerCase('en')
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/gu, ' ');
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

function phrasePattern(phrase: string): RegExp {
  const lead = LEADING_LETTER.test(phrase) ? '(?<!\\p{L})' : '';
  const tail = TRAILING_LETTER.test(phrase) ? '(?!\\p{L})' : '';
  return new RegExp(`${lead}${escape(phrase)}${tail}`, 'u');
}

export function parseAdContentRules(raw: string | undefined): AdContentRules {
  if (raw === undefined || raw.trim() === '') return { status: 'absent' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return { status: 'invalid' };
  }
  if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) return { status: 'invalid' };
  const rules: AdContentRule[] = [];
  const classes = Object.entries(parsed as Record<string, unknown>);
  if (classes.length === 0) return { status: 'invalid' };
  for (const [ruleClass, phrases] of classes) {
    if (!P2P_RULE_CLASS.test(ruleClass) || !Array.isArray(phrases) || phrases.length === 0) return { status: 'invalid' };
    for (const phrase of phrases) {
      if (typeof phrase !== 'string') return { status: 'invalid' };
      const folded = fold(phrase.trim());
      if (folded.length < 2 || folded.length > 64) return { status: 'invalid' };
      rules.push({ ruleClass, pattern: phrasePattern(folded) });
    }
  }
  return { status: 'active', rules };
}

export function brokenRuleClass(rules: AdContentRules, text: string): string | null {
  if (rules.status !== 'active' || text.trim() === '') return null;
  const folded = fold(text);
  return rules.rules.find((rule) => rule.pattern.test(folded))?.ruleClass ?? null;
}
