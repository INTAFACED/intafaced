import { describe, expect, it } from 'vitest';
import { LinearPattern, PatternError, MAX_NFA_STATES } from './linear-pattern.js';

function jsWhole(pattern: string): RegExp | null {
  try {
    return new RegExp(`^(?:${pattern})$`, 'u');
  } catch {
    return null;
  }
}

describe('the reason this engine exists', () => {
  it('runs the payload that blocked the event loop, and answers correctly', () => {
    const evil = LinearPattern.compile('(a+)+b');
    expect(evil.stateCount).toBeLessThanOrEqual(MAX_NFA_STATES);
    expect(evil.test('a'.repeat(33))).toBe(false);
  });

  it('is bounded by the value cap, not defeated by it', () => {
    const input = 'a'.repeat(512);

    for (const source of ['(a+)+b', '(a|a)*b', '(x+x+)+y', '([a-z]+)*$', '(a*)*b']) {
      const p = LinearPattern.compile(source);
      expect(p.stateCount).toBeLessThanOrEqual(MAX_NFA_STATES);
      const probe = source.includes('x') ? 'x'.repeat(512) : input;
      expect(typeof p.test(probe), source).toBe('boolean');
    }
  });

  it('bounds the worst automaton the caps allow', () => {
    const worst = LinearPattern.compile('(?:a?a?a?a?a?a?a?a?a?a?){60}');
    expect(worst.stateCount).toBeLessThanOrEqual(MAX_NFA_STATES);
    expect(typeof worst.test('a'.repeat(512))).toBe('boolean');
  });

  it('refuses an automaton bigger than the budget rather than building it', () => {
    expect(() => LinearPattern.compile('(a{100}){100}')).toThrow(PatternError);
    expect(() => LinearPattern.compile('a{1001}')).toThrow(/repetition count above/);
    expect(() => LinearPattern.compile('(?:(?:(?:a{50}){50}){50}){50}')).toThrow(PatternError);
  });
});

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

  it('agrees with RegExp on every accepted pattern and every probe', () => {
    let checks = 0;

    for (const source of PATTERNS) {
      const linear = LinearPattern.compile(source);
      const js = jsWhole(source);

      expect(js, `accepted ${JSON.stringify(source)} but RegExp rejects it`).not.toBeNull();

      for (const probe of PROBES) {
        checks++;
        expect(linear.test(probe), `${JSON.stringify(source)} vs ${JSON.stringify(probe)}`).toBe(js!.test(probe));
      }
    }

    expect(checks).toBeGreaterThan(2_000);
  });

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

  it('anchors the whole value, without rewriting the pattern', () => {
    expect(LinearPattern.compile('[0-9]{4}').test('1234')).toBe(true);
    expect(LinearPattern.compile('[0-9]{4}').test('1234abcd')).toBe(false);
    expect(LinearPattern.compile('[0-9]{4}').test('ab1234')).toBe(false);

    expect(LinearPattern.compile('^[0-9]{4}$').test('1234')).toBe(true);
    expect(LinearPattern.compile('^[0-9]{4}$').test('x1234')).toBe(false);
  });
});

describe('the escaped dollar sign', () => {
  it('compiles, and matches a literal dollar sign', () => {
    for (const source of ['\\$', '\\d+\\$', '^\\d+\\$', '\\d+\\$$', '[0-9]+\\.[0-9]{2}\\$']) {
      const p = LinearPattern.compile(source);
      const js = jsWhole(source)!;
      for (const probe of ['', '$', '1$', '12$', '12', '12.50$', 'x$']) {
        expect(p.test(probe), `${JSON.stringify(source)} vs ${JSON.stringify(probe)}`).toBe(js.test(probe));
      }
    }

    expect(LinearPattern.compile('\\d+\\$').test('1234$')).toBe(true);
    expect(LinearPattern.compile('\\d+\\$').test('1234')).toBe(false);
  });

  it('still treats a bare trailing $ as the anchor it is', () => {
    expect(LinearPattern.compile('\\d+$').test('1234')).toBe(true);
    expect(LinearPattern.compile('\\d+$').test('1234$')).toBe(false);
  });
});

describe('what it refuses, and why', () => {
  const UNSUPPORTED: Array<[string, RegExp]> = [
    ['(?=a)b', /lookahead/],
    ['(?!a)b', /lookahead/],
    ['(?<=a)b', /lookbehind/],
    ['(?<name>a)', /lookbehind or named group/],
    ['(a)\\1', /backreference/],
    ['\\k<n>', /named backreference/],
    ['\\bword', /word boundary/],
    ['a\\B', /word boundary/],
    ['\\p{L}+', /Unicode property/],
  ];

  it('never silently accepts an unsupported construct as literal text', () => {
    for (const [source] of UNSUPPORTED) {
      expect(() => LinearPattern.compile(source)).toThrow(PatternError);
    }
  });

  it('reports a syntax error as a syntax error', () => {
    for (const source of ['[unclosed', '(unclosed', 'unopened)', 'a**', 'a{2,1}', '[z-a]', '\\', '\\q', '*x', '^*', '$+']) {
      let thrown: unknown;
      try {
        LinearPattern.compile(source);
      } catch (err) {
        thrown = err;
      }
      expect(thrown, source).toBeInstanceOf(PatternError);
      expect((thrown as PatternError).problem, source).toBe('syntax');
    }
  });
});

describe('the stray quantifier brace', () => {
  const STRAY = [
    '[0-9]{3}{2}',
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

  it('refuses at registration what RegExp refuses at registration', () => {
    for (const source of STRAY) {
      expect(jsWhole(source), `RegExp unexpectedly accepts ${JSON.stringify(source)}`).toBeNull();

      let thrown: unknown;
      try {
        LinearPattern.compile(source);
      } catch (err) {
        thrown = err;
      }
      expect(thrown, `accepted ${JSON.stringify(source)}, which RegExp rejects`).toBeInstanceOf(PatternError);
      expect((thrown as PatternError).problem, source).toBe('syntax');
    }
  });

  it('does not turn a doubled quantifier into literal text', () => {
    let accepted: LinearPattern | null = null;
    try {
      accepted = LinearPattern.compile('[0-9]{3}{2}');
    } catch {
      accepted = null;
    }
    expect(accepted, 'the old engine accepted this and matched the literal "123{2}"').toBeNull();

    for (const [source, literal] of [
      ['{2}', '{2}'],
      ['a}', 'a}'],
    ] as const) {
      let p: LinearPattern | null = null;
      try {
        p = LinearPattern.compile(source);
      } catch {
        p = null;
      }
      expect(p, `${JSON.stringify(source)} must not compile to the literal ${JSON.stringify(literal)}`).toBeNull();
    }
  });

  it('still lets an operator write a literal brace on purpose', () => {
    for (const source of ['\\{', '\\}', '\\{2\\}', '[{}]', 'a\\{2\\}b', '[{]x[}]']) {
      const p = LinearPattern.compile(source);
      const js = jsWhole(source);
      expect(js, source).not.toBeNull();
      for (const probe of ['', '{', '}', '{2}', 'a{2}b', '{x}', 'x']) {
        expect(p.test(probe), `${JSON.stringify(source)} vs ${JSON.stringify(probe)}`).toBe(js!.test(probe));
      }
    }
  });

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

  it('composes with an outer negation', () => {
    const ws = LinearPattern.compile('[^\\S]');
    for (const c of ['\t', '\n', ' ', ' ', '　']) expect(ws.test(c), JSON.stringify(c)).toBe(true);
    for (const c of ['a', '0', '_', '​']) expect(ws.test(c), JSON.stringify(c)).toBe(false);

    expect(LinearPattern.compile('[\\d\\D]').test('\n')).toBe(true);
    for (const c of ['', 'a', '0', '\n']) expect(LinearPattern.compile('[^\\d\\D]').test(c)).toBe(false);
  });

  it('stays cheap — a folded complement is still one instruction', () => {
    const wide = LinearPattern.compile(`[${'\\S'.repeat(60)}]{200}`);
    expect(wide.stateCount).toBeLessThanOrEqual(MAX_NFA_STATES);
    expect(typeof wide.test('a'.repeat(512))).toBe('boolean');
  });
});
