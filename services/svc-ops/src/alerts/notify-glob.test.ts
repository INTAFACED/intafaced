import { describe, expect, it } from 'vitest';
import type { OpsAlertMatcher } from '@intafaced/contracts';
import { matchersHold, parseMatchers } from './notify.js';

// A stored match pattern is matched in time bounded by its length, whatever its stars.
const LIMIT_MS = 50;
const LONG_A = 'a'.repeat(200);

const TRIES = 10;

/** The fastest of a few runs: a busy machine can pause any one run past the limit, a slow pattern is slow in all of them. */
function fastestMs(matchers: OpsAlertMatcher[], labels: Record<string, string>): number {
  let fastest = Infinity;
  for (let run = 0; run < TRIES && fastest >= LIMIT_MS; run += 1) {
    const start = performance.now();
    matchersHold(matchers, labels);
    fastest = Math.min(fastest, performance.now() - start);
  }
  return fastest;
}

/** The worst shapes the save check accepts: runs of stars before a missing letter, and stars between letters. */
function acceptedWorstCases(): string[] {
  const out: string[] = [];
  for (let stars = 1; stars <= 79; stars += 1) out.push(`${'*'.repeat(stars)}x`);
  for (let pairs = 1; pairs <= 39; pairs += 1) out.push(`${'*a'.repeat(pairs)}x`);
  out.push('*'.repeat(80), `${'a*'.repeat(40)}`, `x${'*'.repeat(79)}`);
  return out;
}

/** The old regex form, used only as an oracle on patterns too short to backtrack far. */
function regexOracle(pattern: string, value: string): boolean {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*');
  return new RegExp(`^${escaped}$`).test(value.slice(0, 200));
}

describe('match and nmatch on a stored pattern (#12763)', () => {
  it("finishes in under 50 ms for every worst-case pattern parseMatchers accepts, '*'.repeat(79) + 'x' included", () => {
    for (const value of acceptedWorstCases()) {
      for (const op of ['match', 'nmatch'] as const) {
        const matchers = parseMatchers([{ label: 'team', op, value }]);
        for (const label of [LONG_A, `${'a'.repeat(199)}x`, 'a.'.repeat(100)]) {
          expect(fastestMs(matchers, { team: label }), `${op} ${value.length} chars against ${label.length}`).toBeLessThan(LIMIT_MS);
        }
      }
    }
  });

  it('gives the same answer as the whole-value glob it replaced', () => {
    const cases: Array<[string, string, boolean]> = [
      ['o*', 'ops', true],
      ['o*', 'pay', false],
      ['*s', 'ops', true],
      ['p*y', 'pay', true],
      ['p*y', 'pays', false],
      ['*', '', true],
      ['**', 'anything', true],
      ['a.b', 'a.b', true],
      ['a.b', 'axb', false],
      ['*x', LONG_A, false],
      [`${'*'.repeat(79)}x`, `${'a'.repeat(199)}x`, true],
      ['a*', 'a\nb', false],
      ['a*b', 'a\rb', false],
    ];
    for (const [pattern, value, held] of cases) {
      expect(matchersHold([{ label: 'team', op: 'match', value: pattern }], { team: value }), `${pattern} ~ ${JSON.stringify(value)}`).toBe(
        held,
      );
      expect(matchersHold([{ label: 'team', op: 'nmatch', value: pattern }], { team: value })).toBe(!held);
      expect(regexOracle(pattern, value)).toBe(held);
    }
  });

  it('agrees with the regex form on short patterns drawn from the accepted alphabet', () => {
    let seed = 12763;
    const next = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const patternChars = 'ab.*';
    const valueChars = 'ab.\n';
    for (let round = 0; round < 3000; round += 1) {
      const pattern = Array.from({ length: 1 + next(6) }, () => patternChars[next(patternChars.length)]).join('');
      const value = Array.from({ length: next(8) }, () => valueChars[next(valueChars.length)]).join('');
      const held = matchersHold([{ label: 'team', op: 'match', value: pattern }], { team: value });
      expect(held, `${pattern} ~ ${JSON.stringify(value)}`).toBe(regexOracle(pattern, value));
    }
  });

  it('reads only the first 200 characters of a label value, as before', () => {
    const value = `${'a'.repeat(200)}x`;
    expect(matchersHold([{ label: 'team', op: 'match', value: '*x' }], { team: value })).toBe(false);
    expect(matchersHold([{ label: 'team', op: 'match', value: 'a*' }], { team: value })).toBe(true);
  });

  it('keeps a missing label out of match and inside nmatch', () => {
    expect(matchersHold([{ label: 'team', op: 'match', value: '*' }], {})).toBe(false);
    expect(matchersHold([{ label: 'team', op: 'nmatch', value: '*' }], {})).toBe(true);
  });
});
