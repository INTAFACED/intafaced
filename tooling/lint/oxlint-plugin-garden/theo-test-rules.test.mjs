import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const CONFIG = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
const skip = { skip: !existsSync(OXLINT) && 'no node_modules' };

function lint(files, { env = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'garden-theo-test-'));
  try {
    const config = { ...CONFIG, jsPlugins: CONFIG.jsPlugins.map((p) => join(ROOT, p)) };
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify(config));
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', join(dir, '.oxlintrc.json'), '--format', 'unix', ...Object.keys(files)], {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, ...env },
      });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    return out.split('\n').filter((l) => /:\d+:\d+:/.test(l));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const has = (out, file, rule) => out.some((l) => l.startsWith(`${file}:`) && l.includes(rule));

// Catches: regressions in no-mock-soup-in-tests allowing vi.mock/vi.doMock/vi.spyOn/Layer.mock into new tests; types and existing tests miss lint rule regressions
test('no-mock-soup-in-tests fires on vi.mock, vi.doMock, vi.spyOn, and Layer.mock with root-cause fix message', skip, () => {
  const out = lint({
    'services/svc-x/src/bad.test.ts': [
      "vi.mock('./dep');",
      "vi.doMock('./dep2');",
      "vi.spyOn(obj, 'fn');",
      'Layer.mock(Service, {});',
      '',
    ].join('\n'),
    'services/svc-x/src/good.test.ts': 'export const ok = 1 + 1;\n',
    'services/svc-x/src/prod.ts': "vi.mock('./dep');\n",
  });
  const hits = out.filter((l) => l.startsWith('services/svc-x/src/bad.test.ts:') && l.includes('garden(no-mock-soup-in-tests)'));
  assert.equal(hits.length, 4, out.join('\n'));
  assert.ok(hits.every((l) => l.includes('legacy-mock-soup-allowlist.json')));
  assert.ok(!has(out, 'services/svc-x/src/good.test.ts', 'garden(no-mock-soup-in-tests)'));
  assert.ok(!has(out, 'services/svc-x/src/prod.ts', 'garden(no-mock-soup-in-tests)'));
});

// Catches: regressions in no-wall-clock-in-tests allowing Date.now(), performance.now(), process.hrtime(), or new Date() in tests
test('no-wall-clock-in-tests fires on wall-clock readings and allows vi.setSystemTime / fixed epoch', skip, () => {
  const out = lint({
    'services/svc-x/src/clock.test.ts': [
      'const a = Date.now();',
      'const b = performance.now();',
      'const c = process.hrtime.bigint();',
      'const d = new Date();',
      'export const sum = [a, b, c, d];',
      '',
    ].join('\n'),
    'services/svc-x/src/clean.test.ts': [
      "vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));",
      'export const fixed = new Date(1700000000000);',
      '',
    ].join('\n'),
  });
  const hits = out.filter((l) => l.startsWith('services/svc-x/src/clock.test.ts:') && l.includes('garden(no-wall-clock-in-tests)'));
  assert.equal(hits.length, 4, out.join('\n'));
  assert.ok(hits[0].includes('vi.useFakeTimers()'));
  assert.ok(!has(out, 'services/svc-x/src/clean.test.ts', 'garden(no-wall-clock-in-tests)'));
});

// Catches: regressions in no-real-time-wait-in-tests and no-polling-loop-in-tests allowing flaky sleeps and polling loops
test('no-real-time-wait-in-tests and no-polling-loop-in-tests fire on sleeps, raw setTimeout, and spin loops', skip, () => {
  const out = lint({
    'services/svc-x/src/wait.test.ts': [
      "import { setTimeout as delay } from 'node:timers/promises';",
      'export async function run(ms: number) {',
      '  await delay(ms);',
      '  await sleep(ms);',
      '  setTimeout(() => {}, 20);',
      '  while (!ready) {',
      '    await Promise.resolve();',
      '  }',
      '}',
      '',
    ].join('\n'),
    'services/svc-x/src/fake.test.ts': [
      'vi.useFakeTimers();',
      'setTimeout(() => {}, 20);',
      'export async function flush() {',
      '  for (let i = 0; i < 3; i++) await Promise.resolve();',
      '}',
      '',
    ].join('\n'),
  });
  const waitHits = out.filter((l) => l.startsWith('services/svc-x/src/wait.test.ts:') && l.includes('garden(no-real-time-wait-in-tests)'));
  assert.equal(waitHits.length, 3, out.join('\n'));
  assert.ok(waitHits[0].includes('vi.useFakeTimers()'));
  assert.ok(has(out, 'services/svc-x/src/wait.test.ts', 'garden(no-polling-loop-in-tests)'), out.join('\n'));
  assert.ok(!has(out, 'services/svc-x/src/fake.test.ts', 'garden(no-real-time-wait-in-tests)'));
  assert.ok(!has(out, 'services/svc-x/src/fake.test.ts', 'garden(no-polling-loop-in-tests)'));
});

// Catches: regressions in no-test-timeout-or-unreasoned-skip allowing per-test timeouts or unquarantined skips
test('no-test-timeout-or-unreasoned-skip fires on timeout overrides and unreasoned skips, allows quarantine comment', skip, () => {
  const skipWord = 'skip';
  const out = lint({
    'services/svc-x/src/skip.test.ts': [
      "it('slow', () => {}, 30000);",
      "it('retry', { retry: 2 }, () => {});",
      `it.${skipWord}('unreasoned', () => {});`,
      'beforeAll(() => {}, 60000);',
      '',
    ].join('\n'),
    'services/svc-x/src/ok.test.ts': [
      '// quarantine: #1234 waiting on upstream fix',
      `it.${skipWord}('quarantined', () => {});`,
      `describe.${skipWord}('suite (Postgres unavailable)', () => {});`,
      '',
    ].join('\n'),
  });
  const hits = out.filter(
    (l) => l.startsWith('services/svc-x/src/skip.test.ts:') && l.includes('garden(no-test-timeout-or-unreasoned-skip)'),
  );
  assert.equal(hits.length, 4, out.join('\n'));
  assert.ok(hits.some((l) => l.includes('project timeout is the ceiling')));
  assert.ok(hits.some((l) => l.includes('quarantine: #1234')));
  assert.ok(!has(out, 'services/svc-x/src/ok.test.ts', 'garden(no-test-timeout-or-unreasoned-skip)'));
});

// Catches: allowlist cap tracker letting extra violations slip past a file's legacy cap
test('shrinking allowlist cap allows up to maxOccurrences and fails on the next violation', skip, () => {
  const dir = mkdtempSync(join(tmpdir(), 'garden-theo-cap-'));
  try {
    const config = {
      ...CONFIG,
      jsPlugins: CONFIG.jsPlugins.map((p) => join(ROOT, p)),
      rules: { 'garden/no-mock-soup-in-tests': ['error', { maxOccurrences: 1 }] },
    };
    writeFileSync(join(dir, '.oxlintrc.json'), JSON.stringify(config));
    const file = 'services/svc-x/src/capped.test.ts';
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), "vi.mock('./a');\nvi.mock('./b');\n");
    let out = '';
    try {
      out = execFileSync(OXLINT, ['-c', join(dir, '.oxlintrc.json'), '--format', 'unix', file], { cwd: dir, encoding: 'utf8' });
    } catch (e) {
      out = String(e.stdout ?? '');
    }
    const hits = out.split('\n').filter((l) => l.includes('garden(no-mock-soup-in-tests)'));
    assert.equal(hits.length, 1, `expected only the 2nd mock to fire past cap=1:\n${out}`);
    assert.ok(hits[0].startsWith(`${file}:2:`), hits[0]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
