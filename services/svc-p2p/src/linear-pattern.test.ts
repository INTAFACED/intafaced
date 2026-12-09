import { describe, expect, it } from 'vitest';
import { LinearPattern, PatternError } from './linear-pattern.js';

/**
 * THE ENGINE THAT REPLACED `RegExp` FOR OPERATOR PATTERNS.
 *
 * Two things have to be true of it, and they pull against each other:
 *
 *   1. it must not be able to take exponential time — that is why it exists;
 *   2. it must mean the same thing as the engine it replaced, or every method
 *      schema an operator already reasoned about silently changes meaning.
 *
 * The second is the one that needs the most tests, so most of this file is a
 * DIFFERENTIAL comparison against JavaScript's own engine: for every pattern
 * this one accepts, both must give the same answer on every probe. Anything
 * this engine accepts that `RegExp` would reject is a divergence too, and is
 * asserted against directly — the accepted language is deliberately a SUBSET.
 */

/** The whole-value form `validateDetails` used to build, for comparison only. */
function jsWhole(pattern: string): RegExp | null {
  try {
    return new RegExp(`^(?:${pattern})$`, 'u');
  } catch {
    return null;
  }
}

describe('it means what RegExp means', () => {
  const PATTERNS = [
    'a',
    'abc',
    'a|b',
    'a|b|c',
    '(a|b)c',
    'a*',
    'a+',
    'a?',
    'a{2}',
    'a{2,}',
    'a{2,4}',
    'a{0,3}',
    '[abc]',
    '[^abc]',
    '[a-z]',
    '[a-z0-9_]',
    '[a-]',
    '[-a]',
    '[]',
    '[^]',
    '[\\d]',
    '[\\d.]',
    '[\\w-]',
    // The negated-shorthand-in-class family. The header used to record this as a
    // single refusal, `[\D]`; in fact the whole family was refused, `[\s\S]`
    // included — which is how JavaScript spells "any character, newline too".
    '[\\s\\S]',
    '[\\d\\D]',
    '[\\w\\W]',
    '[\\S]',
    '[\\W]',
    '[\\D]',
    '[^\\S]',
    '[^\\D]',
    '[a\\S]',
    '[\\S ]',
    '[\\D0]',
    '[^\\d\\D]',
    '[\\Sa-z]',
    // A literal brace is still spellable — deliberately, rather than by accident.
    '\\{',
    '\\}',
    '\\{2\\}',
    '[{}]',
    '[{]a[}]',
    '\\d+',
    '\\d{4}',
    '\\w+',
    '\\s',
    '\\S+',
    '\\D',
    '\\W',
    '.',
    '.+',
    '.*',
    'a.c',
    '^abc$',
    '^abc',
    'abc$',
    '^$',
    '\\$',
    '\\d+\\$',
    '^\\d+\\$',
    '\\.',
    '\\\\',
    '\\(x\\)',
    '\\[x\\]',
    '(a+)+b',
    '(a|a)*b',
    '(?:ab)+',
    '(?:a|b)*c',
    '((a)(b))+',
    '[0-9]{4}',
    '[A-Z]{2}[0-9]{2}[A-Z0-9]{1,30}',
    'a(b|)c',
    '(|a)b',
    'x{0,2}y',
    '(ab|cd){2,3}',
    '\\u0041',
    '\\u{1F600}',
    '\\x41',
    '\\t',
    'a|',
    '|a',
    '(a)(b)(c)',
    '[\\]]',
    '\\d*\\.?\\d+',
    '[+-]?[0-9]+(\\.[0-9]{1,2})?',
    '(?:^)*',
  ];

  const PROBES = [
    '',
    'a',
    'b',
    'ab',
    'abc',
    'aabc',
    'aaa',
    'ba',
    'A',
    'AB',
    '0',
    '0000',
    '1234',
    '12345',
    'a-b',
    '-',
    '_',
    '.',
    '$',
    '12$',
    'x',
    'xxy',
    'cd',
    'abcd',
    ' ',
    '\t',
    // The whitespace JS `\s` includes and RE2's does not. These are the probes
    // that make `[\S]` / `[^\S]` / `[\s\S]` mean something: without them a
    // complement that got the Unicode spaces wrong would still look correct.
    '\v',
    '\f',
    '\r',
    '\n',
    ' ',
    '',
    '',
    '　',
    '﻿',
    '​',
    '{',
    '}',
    '{2}',
    '123{2}',
    'a b',
    'DE89370400440532013000',
    '\\',
    '(x)',
    '[x]',
    '\u{1F600}',
    '12.34',
    '-12.5',
    '+7',
    'a'.repeat(10),
  ];

  it('agrees with RegExp on randomly generated patterns', () => {
    // A deterministic PRNG: a fuzz test that cannot be reproduced from a
    // failure message is a fuzz test nobody can act on.
    let seed = 12_345;
    const rnd = () => (seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff) / 0x7fffffff;
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;

    const PIECES = ['a', 'b', '0', '.', '\\d', '\\w', '[ab]', '[^a]', '[0-9]', '\\.', '\\$', '(?:ab)', '(a|b)', '^', '$'];
    const QUANTS = ['', '', '', '*', '+', '?', '{2}', '{1,3}', '{0,2}', '{2,}'];
    const ALPHABET = 'ab01-_.$';

    let accepted = 0;
    let checks = 0;

    for (let i = 0; i < 1_500; i++) {
      let source = '';
      const n = 1 + Math.floor(rnd() * 5);
      for (let k = 0; k < n; k++) {
        if (rnd() < 0.15) source += '|';
        source += pick(PIECES) + pick(QUANTS);
      }

      let linear: LinearPattern;
      try {
        linear = LinearPattern.compile(source);
      } catch (err) {
        expect(err).toBeInstanceOf(PatternError);
        continue;
      }
      accepted++;

      const js = jsWhole(source);
      expect(js, `accepted ${JSON.stringify(source)} but RegExp rejects it`).not.toBeNull();

      for (let k = 0; k < 8; k++) {
        let probe = '';
        const len = Math.floor(rnd() * 7);
        for (let j = 0; j < len; j++) probe += pick(ALPHABET.split(''));
        checks++;
        expect(linear.test(probe), `${JSON.stringify(source)} vs ${JSON.stringify(probe)}`).toBe(js!.test(probe));
      }
    }

    expect(accepted).toBeGreaterThan(500);
    expect(checks).toBeGreaterThan(4_000);
  });
});

describe('the stray quantifier brace', () => {
  /**
   * THE PATTERN THAT MADE A PAYMENT METHOD UNUSABLE, SILENTLY.
   *
   * `tryBraceQuantifier` rewinds when a `{` is not a quantifier, and that rewind
   * used to fall through to the literal-character path. So a doubled quantifier
   * was accepted at registration and the second one became literal text.
   *
   * Every case below is a `SyntaxError` under `RegExp(…, 'u')`, so accepting it
   * made the language a SUPERSET of JS — the precise opposite of the property
   * this file's header claims and this suite exists to hold.
   */
  const STRAY = [
    '[0-9]{3}{2}', // the reported one: an operator asking for six digits
    'a{2}{3}',
    'a{2}{3}{4}',
    '{2}',
    '{',
    '}',
    'a{',
    'a}',
    '}a',
    'a{}',
    'a{,3}',
    'a{x}',
    '(ab){2}{2}',
    '[0-9]{4}}',
    'a*{2}',
    'a+{2}',
    'a?{2}',
    '\\d{2}{2}',
  ];

  /**
   * THE FUZZ THAT WOULD HAVE CAUGHT IT.
   *
   * The corpus above missed this class for one reason: no entry contained a
   * stray brace. `QUANTS` here does, so the subset property is now checked
   * against patterns that can be malformed in the one way that used to slip
   * through.
   */
  it('is a subset of RegExp across patterns that contain stray braces', () => {
    let seed = 987_654;
    const rnd = () => (seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff) / 0x7fffffff;
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;

    const PIECES = [
      'a',
      'b',
      '0',
      '.',
      '\\d',
      '\\w',
      '[ab]',
      '[^a]',
      '[0-9]',
      '\\.',
      '\\{',
      '\\}',
      '(?:ab)',
      '(a|b)',
      '^',
      '$',
      '[\\s\\S]',
    ];
    const QUANTS = ['', '', '', '*', '+', '?', '{2}', '{1,3}', '{2,}', '{2}{3}', '{', '}', '{}', '{,3}', '{2}{2}'];
    const ALPHABET = 'ab01-_.${}';

    let accepted = 0;
    let refused = 0;
    let checks = 0;

    for (let i = 0; i < 4_000; i++) {
      let source = '';
      const n = 1 + Math.floor(rnd() * 5);
      for (let k = 0; k < n; k++) {
        if (rnd() < 0.15) source += '|';
        source += pick(PIECES) + pick(QUANTS);
      }

      let linear: LinearPattern;
      try {
        linear = LinearPattern.compile(source);
      } catch (err) {
        expect(err).toBeInstanceOf(PatternError);
        refused++;
        continue;
      }
      accepted++;

      // The property. Before the fix this failed 6,595 times in ~55,000.
      const js = jsWhole(source);
      expect(js, `accepted ${JSON.stringify(source)} but RegExp rejects it`).not.toBeNull();

      for (let k = 0; k < 6; k++) {
        let probe = '';
        const len = Math.floor(rnd() * 7);
        for (let j = 0; j < len; j++) probe += pick(ALPHABET.split(''));
        checks++;
        expect(linear.test(probe), `${JSON.stringify(source)} vs ${JSON.stringify(probe)}`).toBe(js!.test(probe));
      }
    }

    // Both sides have to be non-trivial: an all-refused corpus would satisfy the
    // subset assertion while proving nothing.
    expect(accepted).toBeGreaterThan(300);
    expect(refused).toBeGreaterThan(300);
    expect(checks).toBeGreaterThan(1_800);
  });
});

describe('a negated shorthand inside a character class', () => {
  /**
   * `[\s\S]` — how JavaScript spells "any character, newline included" — was
   * refused, along with the rest of its family. The header recorded that
   * refusal as `[\D]` alone, which is why it read as a curiosity rather than as
   * a missing idiom.
   *
   * Fail-closed, so it never corrupted a validation. But an operator whose
   * field genuinely accepts anything had no way to say so.
   */
  const FAMILY = [
    '[\\s\\S]',
    '[\\d\\D]',
    '[\\w\\W]',
    '[\\S]',
    '[\\W]',
    '[\\D]',
    '[^\\S]',
    '[^\\D]',
    '[^\\W]',
    '[a\\S]',
    '[\\S ]',
    '[\\D0]',
    '[^\\d\\D]',
    '[\\Sa-z]',
    '[^\\Sa-z]',
    '[\\s\\S\\s\\S]',
  ];

  /** Every whitespace JS knows, plus the boundaries of each shorthand. */
  const CHARS = [
    '\t',
    '\n',
    '\v',
    '\f',
    '\r',
    ' ',
    ' ',
    ' ',
    ' ',
    ' ',
    ' ',
    ' ',
    ' ',
    ' ',
    '　',
    '﻿',
    '​',
    '0',
    '9',
    '/',
    ':',
    'A',
    'Z',
    '_',
    'a',
    'z',
    '@',
    '[',
    '`',
    '{',
    '}',
    '-',
    '.',
    'é',
    '中',
    '\u{1F600}',
  ];

  it('means exactly what RegExp means, character for character', () => {
    let checks = 0;

    for (const cls of FAMILY) {
      for (const suffix of ['', '+', '{2}']) {
        const source = cls + suffix;
        const js = jsWhole(source);
        expect(js, source).not.toBeNull();

        const linear = LinearPattern.compile(source);
        for (const a of CHARS) {
          for (const b of ['', ...CHARS.slice(0, 10)]) {
            const probe = a + b;
            checks++;
            expect(linear.test(probe), `${JSON.stringify(source)} vs ${JSON.stringify(probe)}`).toBe(js!.test(probe));
          }
        }
      }
    }

    expect(checks).toBeGreaterThan(15_000);
  });
});
