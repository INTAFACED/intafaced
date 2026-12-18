import assert from 'node:assert/strict';
import test from 'node:test';
import { classify } from '../lint/oxlint-plugin-garden/comment-keep.mjs';

const kinds = (path, text) => classify(path, text).map((c) => c.keep);

// Catches: the no-comment lint refusing a comment a tool reads (a lint or type directive, a journey's World or Source line, an
// owner setting's doc block, an External: constraint, a doctest's body, as the first Rust cut did): only
// this list lets it stay.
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
