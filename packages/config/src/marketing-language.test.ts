import { describe, expect, it } from 'vitest';
import { MARKETING_BAN_WORDS, OWNER_SEAL_MARKER, findUnsealedMarketingClaims } from './marketing-language.js';

type CopyRules = { CLAIM_WORDS: readonly string[]; unsealedClaims: (line: string, previousLine?: string) => string[] };
const copyRulesUrl = new URL('../../../tooling/lint/oxlint-plugin-garden/copy-rules.js', import.meta.url).href;
const { CLAIM_WORDS, unsealedClaims } = (await import(copyRulesUrl)) as CopyRules;

describe('marketing language ban (D26-P0-16 / §8.9)', () => {




  it('stays in lockstep with the copy lint rule that applies it (seal + words)', () => {
    expect([...CLAIM_WORDS]).toEqual([...MARKETING_BAN_WORDS]);
    for (const word of MARKETING_BAN_WORDS) {
      const claim = `Every vault is ${word}.`;
      expect(unsealedClaims(claim), `the rule refuses an unsealed "${word}"`).toEqual([word]);
      expect(findUnsealedMarketingClaims(claim).map((h) => h.word)).toEqual([word]);
      expect(unsealedClaims(`${claim} ${OWNER_SEAL_MARKER}`), `the rule accepts the seal ${OWNER_SEAL_MARKER}`).toEqual([]);
      expect(unsealedClaims(claim, OWNER_SEAL_MARKER)).toEqual([]);
    }
  });
});
