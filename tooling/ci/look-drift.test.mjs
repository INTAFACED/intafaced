import test from 'node:test';
import assert from 'node:assert/strict';
import { judgeFile, judgeLine } from './look-drift.mjs';

// Each case compares a judgement with its expected value; the counter proves every case in a block ran.
function counter() {
  const eq = (got, want, m) => {
    eq.count++;
    assert.deepEqual(got, want, m);
  };
  eq.count = 0;
  return eq;
}

test('judgeFile: rule 6, a room never reads an old token name, and is told the role (issue 13342)', () => {
  const eq = counter();
  const rule = (path, text) => judgeFile(path, text).findings.map((x) => [x.rule, x.use]);
  const room = (line) => rule('apps/customer/src/features/x/X.css', `.x {\n${line}\n}`)[0] ?? [];
  const tsx = (line) => rule('apps/customer/src/features/x/X.tsx', line)[0] ?? [];
  const old = [
    ['--color-muted', '--lit-text-2'],
    ['--color-divider', '--lit-line-strong'],
    ['--color-shell', '--lit-page-2'],
    ['--color-positive', '--lit-up-text'],
    ['--color-something-new', 'a --lit-* colour role'],
    ['--font-sans', '--lit-font-ui'],
    ['--text-14', '--lit-type-body-size'],
    ['--text-15', '--lit-type-notice-size'],
    ['--text-18', '--lit-type-heading-size'],
    ['--spacing-12', 'a --lit-gap-* or --lit-pad-* role, or --if-space-*'],
    ['--if-fg', '--lit-text-1'],
    ['--if-fg-2', '--lit-text-2'],
    ['--if-bg', '--lit-page'],
    ['--if-lime', '--lit-accent-fill'],
    ['--if-up-text', '--lit-up-text'],
    ['--if-down-bg', 'color-mix() of --lit-down'],
    ['--if-text', '--lit-text-1'],
    ['--if-text-muted', '--lit-text-2'],
    ['--if-text-xs', '--lit-type-micro-size'],
    ['--if-text-base', '--lit-type-body-size'],
    ['--if-leading-base', '--lit-type-body-line'],
    ['--if-weight-md', '--lit-type-heading-weight'],
    ['--if-font-ui', '--lit-font-ui'],
    ['--if-font-mono', '--lit-font-mono'],
    ['--if-r-md', '--lit-radius-tile'],
    ['--if-radius-lg', '--lit-radius-panel'],
    ['--if-r-pill', '--lit-radius-key'],
  ];
  for (const [name, use] of old) {
    eq(room(`  color: var(${name});`), ['old token name', [`${name} -> ${use}`]], `${name} in a room's CSS`);
    eq(tsx(`<div style={{ color: 'var(${name})' }} />`), ['old token name', [`${name} -> ${use}`]], `${name} in a room's TSX`);
  }
  eq(
    tsx(`<p className="text-[var(--if-fg-3)] font-(--font-sans)" />`),
    ['old token name', ['--if-fg-3 -> --lit-text-3', '--font-sans -> --lit-font-ui']],
    'Tailwind arbitrary values',
  );
  const stays = [
    '--if-space-2',
    '--if-space-1-5',
    '--if-dur-200',
    '--if-ease',
    '--if-ease-medium',
    '--if-t-fast',
    '--if-row-h',
    '--if-gutter',
    '--lit-text-1',
    '--lit-type-body-size',
    '--text-xs',
    '--font-mono',
  ];
  for (const name of stays) {
    eq(room(`  gap: var(${name});`), [], `${name} passes`);
  }
  eq(room('  --if-fg: var(--lit-text-1);'), [], 'setting an old name is not reading it');
  eq(room('  /* was var(--if-fg) */ color: var(--lit-text-1);'), [], 'a comment is not a read');
  eq(tsx(`const c = 'var(--lit-text-1)'; // was var(--if-fg)`), [], 'a line comment is not a read');
  eq(rule('packages/ui/src/lit/components/x.css', '.a {\n  color: var(--if-fg);\n}'), [], 'the kit itself is not a room');
  eq(judgeLine('  color: var(--if-fg);', 'css'), [], 'outside a room the rule is off');
  eq(
    judgeFile(
      'apps/customer/src/features/x/X.css',
      '.x {\n  color: var(--if-fg);\n  gap: var(--color-muted);\n}',
      new Set([3]),
    ).findings.map((x) => x.line),
    [3],
    'only added lines are judged',
  );
  assert.equal(eq.count, old.length * 2 + 1 + stays.length + 6, 'every case ran');
});
