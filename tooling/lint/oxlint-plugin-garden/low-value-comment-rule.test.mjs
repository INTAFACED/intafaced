// garden/no-low-value-comment on planted files: a divider, a comment repeating the name below it, commented-out code,
// an unlinked TODO and a JSDoc type are findings; a comment that says why is kept, whatever its length; tests and
// tooling are not judged; `oxlint --fix` deletes dividers and repeated names and leaves the code as it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const skip = !existsSync(OXLINT) && 'no node_modules';
const RULE = 'garden(no-low-value-comment)';

/** Lints planted files with the root config (with --fix when asked); returns the rule's lines and the files after. */
function run(files, { fix = false } = {}) {
  const config = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'garden-low-value-comment-'));
  try {
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify({ ...config, jsPlugins: config.jsPlugins.map((p) => join(ROOT, p)) }));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', '.oxlintrc.json', '--format', 'unix', ...(fix ? ['--fix'] : []), ...Object.keys(files)], {
        cwd: dir,
        encoding: 'utf8',
      });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    const after = Object.fromEntries(Object.keys(files).map((name) => [name, readFileSync(join(dir, name), 'utf8')]));
    return { lines: out.split('\n').filter((l) => l.includes(RULE)), after };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const findings = (lines) => lines.map((l) => Number(/:(\d+):\d+:/u.exec(l)?.[1]));

test('each low-value kind is a finding and a comment that says why is kept', skip, () => {
  const { lines } = run({
    'services/svc-x/src/a.ts': [
      '// ── channels ──────────────────────',
      'export const channels = 1;',
      '/** Create a payment link */',
      'export function createPaymentLink(): void {}',
      '// const old = read();',
      'export const n = 2;',
      '// TODO: page by account',
      'export const later = 3;',
      '/** @param {string} id the id */',
      'export function byId(id: string): string {',
      '  return id;',
      '}',
      '// The venue rounds down, so we round down too: a quote above its fill',
      '// would show a price nobody can get. Rounding up was refused twice by',
      '// the venue for that reason, and a refused order leaves the hold open',
      '// until the sweep, which is the stranded-funds case. Keep it down.',
      'export const rounding = 4;',
      '// TODO: page by account, https://example.com/venue/issues/12',
      'export const linked = 5;',
      '// prettier-ignore',
      'export const grid = [1,0,0,1];',
    ].join('\n'),
    'services/svc-x/src/a.test.ts': '// ── setup ──────────────\nexport const t = 1;\n',
    'tooling/ci/b.mjs': '// ── tooling ──────────────\nexport const e = 1;\n',
  });
  assert.deepEqual(findings(lines), [1, 3, 5, 7, 9], lines.join('\n'));
  assert.ok(
    lines.every((l) => l.startsWith('services/svc-x/src/a.ts')),
    'tests and tooling are not judged',
  );
});

test('--fix deletes dividers and repeated names, keeps what a divider framed, and changes no code', skip, () => {
  const { lines, after } = run(
    {
      'packages/p/src/a.tsx': [
        '// ── channels ──────────────────────',
        'export const channels = 1;',
        '',
        '  // ── 5 · THE FILL ──────────────────',
        '  //',
        "  // Both sides' holds are drawn down in one transaction.",
        '  export const fill = 2;',
        '',
        '/**',
        ' * THE BOUNDARY: how English gets out.',
        ' * ----------',
        ' */',
        'export const door = 3;',
        '/** Create a payment link */',
        'export function createPaymentLink(): void {}',
        'const x = 1; // ---- trailing ----',
        'export const View = () => <span>{x}</span>;',
        '',
      ].join('\n'),
    },
    { fix: true },
  );
  assert.deepEqual(lines, []);
  assert.equal(
    after['packages/p/src/a.tsx'],
    [
      'export const channels = 1;',
      '',
      "  // Both sides' holds are drawn down in one transaction.",
      '  export const fill = 2;',
      '',
      '/**',
      ' * THE BOUNDARY: how English gets out.',
      ' */',
      'export const door = 3;',
      'export function createPaymentLink(): void {}',
      'const x = 1;',
      'export const View = () => <span>{x}</span>;',
      '',
    ].join('\n'),
  );
});
