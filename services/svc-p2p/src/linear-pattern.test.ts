import { describe, expect, it } from 'vitest';
import { LinearPattern, PatternError } from './linear-pattern.js';

function jsWhole(pattern: string): RegExp | null {
  try {
    return new RegExp(`^(?:${pattern})$`, 'u');
  } catch {
    return null;
  }
}

describe('it means what RegExp means', () => {
  it('agrees with RegExp on randomly generated patterns', () => {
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

    expect(accepted).toBeGreaterThan(300);
    expect(refused).toBeGreaterThan(300);
    expect(checks).toBeGreaterThan(1_800);
  });
});

describe('a negated shorthand inside a character class', () => {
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
