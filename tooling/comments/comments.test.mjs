import assert from 'node:assert/strict';
import test from 'node:test';
import { classify } from './comments.mjs';
import { pathsOf, same } from './cut.mjs';

const kinds = (path, text) => classify(path, text).map((c) => c.keep);

// Catches: a cut that deletes a comment a tool reads (a lint or type directive, a journey's World or Source line, an
// owner setting's doc block, an External: constraint, a doctest's body, as the first Rust cut did): the program stays the
// same, so only this list stops it.
test('the keep-list: directives, suppressions, licences, links and outside constraints stay; the rest is cut', () => {
  const text = [
    '#!/usr/bin/env node',
    '// oxlint-disable-next-line no-console -- a CLI prints',
    '// @vitest-environment happy-dom',
    '// SPDX-License-Identifier: MIT',
    '// See https://bugs.webkit.org/show_bug.cgi?id=1',
    '// External: Safari drops the cookie unless SameSite=None',
    '// World: book',
    '// literal-text-ok: a unit, not a sentence',
    '// Adds one to the count.',
    '',
  ].join('\n\n');
  assert.deepEqual(kinds('a.mjs', text), [
    'directive',
    'suppression',
    'directive',
    'licence',
    'link',
    'external',
    'directive',
    'directive',
    null,
  ]);
  // A run of line comments is one comment: a doctest keeps its body, a kept line keeps its sentence.
  const doc = [
    '/// A count is not money:',
    '///',
    '/// ```compile_fail',
    '/// fee(1_000_i128);',
    '/// ```',
    'pub struct Amount(i128);',
    '',
  ].join('\n');
  const env = [
    'export const env = {',
    '  /** Wait before a retry. */',
    '  RETRY_SECONDS: num(),',
    '  /** NO DEFAULT. */',
    '  CAP: num(),',
    '  /** NO DEFAULT; its setting is gone. */',
    '};',
    '',
  ].join('\n');
  assert.deepEqual(
    classify('src/env.ts', env).map((c) => c.keep),
    [null, 'directive', null],
  );
  const reason = [
    '// The store is read once on mount.',
    '// eslint-disable-next-line react-hooks/exhaustive-deps',
    'useEffect(f, []);',
    '',
  ].join('\n');
  assert.deepEqual(
    classify('a.ts', reason).map((c) => c.keep),
    ['suppression'],
  );
  const label = [
    '// LOCAL TEST, not an owner decision: the cap the stack stands in for',
    'const CAP = 5;',
    '// Blank spreads: a LOCAL TEST spread',
    '',
  ].join('\n');
  assert.deepEqual(
    classify('a.mjs', label).map((c) => c.keep),
    ['label', null],
  );
  assert.deepEqual(
    classify('a.rs', doc).map((c) => [c.first, c.last, c.keep]),
    [[0, 4, 'doctest']],
  );
});

// Catches: a cut that changes the program, as the first run's did when it dropped 205 shebangs; types and lint can't
// see it, the syntax-tree comparison is the only thing between the codemod and a broken script.
test('the guard refuses any change beyond comments: a dropped shebang, token or JSX word', () => {
  assert.equal(same('a.mjs', '#!/usr/bin/env node\nf();\n', 'f();\n'), false);
  assert.equal(same('a.ts', 'f(1);\n', 'f(2);\n'), false);
  assert.equal(same('a.tsx', 'const a = <p>hi {x}</p>;\n', 'const a = <p>hi{x}</p>;\n'), false);
  assert.equal(same('a.ts', 'f(1); // x\n', 'f(1);\n'), true);
  assert.equal(same('a.rs', 'let a = 1; // x\n', 'let a = 1;\n'), true);
  assert.equal(same('a.rs', 'let a = 1;\n', 'let a = 2;\n'), false);
});

// Catches: a cut that silently skips a file the caller named, as `--write a.ts b.ts` once skipped a.ts; the run
// reports success and the counts look plausible, so nothing but this test shows the file was never cut.
test('every path on the command line is cut, the first one too, with or without --family and --list', () => {
  assert.deepEqual(pathsOf(['a.mjs', 'b.mjs']), ['a.mjs', 'b.mjs']);
  assert.deepEqual(pathsOf(['a.mjs', '--write', '--family', 'js,rust', 'b.rs']), ['a.mjs', 'b.rs']);
  assert.deepEqual(pathsOf(['--list', 'out.jsonl', 'a.mjs', '--family', 'js']), ['a.mjs']);
});
