// tooling-tests: first. It takes about 30 s on CI (#14528).
// The lint ratchet on planted pull requests in a throwaway repository: a rise fails and names the rule, a rise paid for
// in the same file passes, a change that switches the rule off in its own .oxlintrc.json is still judged by main's, a
// moved function passes, no rule only prints (a printOnly key left in ratchet.json excuses nothing), a new fixed wait
// fails under main's own ratchet.json, and a rule that replaced a test of added files fails there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { countTree } from '../lint/kit-ceilings.mjs';
import { compare, countedIn, enabledRules, lintSide, newRules, ruleOf, suppressionsOf, TEST_FILE, wholeTree } from './lint-ratchet.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(ROOT, 'tooling', 'ci', 'lint-ratchet.mjs');
const OXLINT = join(ROOT, 'node_modules', '.bin', 'oxlint');
const skip = { skip: !existsSync(OXLINT) && 'no node_modules' };
const ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && k !== 'GITHUB_ACTIONS'));

const CAST = 'export const n = ("1" as unknown as number) + 1;\n';
const CONFIG = {
  jsPlugins: ['./tooling/lint/oxlint-plugin-garden/index.js'],
  categories: {},
  rules: { 'garden/no-double-cast': 'error', 'garden/no-promise-copy': 'error' },
};

function repo(starts, config = CONFIG, onMain = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'lint-ratchet-'));
  const git = (...args) => execFileSync('git', args, { cwd: dir, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const write = (files) => {
    for (const [path, text] of Object.entries(files)) {
      if (text === null) {
        rmSync(join(dir, path));
        continue;
      }
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), typeof text === 'string' ? text : JSON.stringify(text, null, 2));
    }
  };
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'test');
  git('config', 'commit.gpgsign', 'false');
  cpSync(join(ROOT, 'tooling', 'lint', 'oxlint-plugin-garden'), join(dir, 'tooling', 'lint', 'oxlint-plugin-garden'), { recursive: true });
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
  write({
    '.gitignore': 'node_modules\n',
    '.oxlintrc.json': config,
    'tooling/lint/ratchet.json': starts,
    'src/a.ts': `${CAST}export function moved() {\n  return ("x" as unknown as number) * 2;\n}\n`,
    ...onMain,
  });
  git('add', '-A');
  git('commit', '-q', '--no-verify', '-m', 'main');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('checkout', '-q', '-b', 'pr');
  return {
    pr(files) {
      write(files);
      git('add', '-A');
      git('commit', '-q', '--no-verify', '-m', 'pr');
      const run = spawnSync(process.execPath, [SCRIPT], { cwd: dir, env: ENV, encoding: 'utf8' });
      return { code: run.status, out: `${run.stdout}${run.stderr}` };
    },
    dir,
    git,
    write,
    done: () => rmSync(dir, { recursive: true, force: true }),
  };
}
const ENFORCING = {};

test('a pull request adding one `as unknown as` fails and names the rule', skip, () => {
  const r = repo(ENFORCING);
  try {
    const { code, out } = r.pr({ 'src/b.ts': CAST });
    assert.equal(code, 1, out);
    assert.match(out, /garden\/no-double-cast rose from 0 to 1/u);
    assert.match(out, /src\/b\.ts:1 {2}`as unknown as` turns type checking off here: narrow with a type guard/u);
  } finally {
    r.done();
  }
});

// Catches: the ratchet exiting 0 without judging when argv[1] is not spelled like its file URL (#16310), which every planted test above misses because they start it by its real path.
test('started through a path that is not its file URL (a symlink here, C:\\… on Windows), the ratchet still judges', skip, () => {
  const r = repo(ENFORCING);
  const links = mkdtempSync(join(tmpdir(), 'lint-ratchet-link-'));
  try {
    r.write({ 'src/b.ts': CAST });
    r.git('add', '-A');
    r.git('commit', '-q', '--no-verify', '-m', 'pr');
    const link = join(links, 'lint-ratchet.mjs');
    symlinkSync(SCRIPT, link);
    const run = spawnSync(process.execPath, [link], { cwd: r.dir, env: ENV, encoding: 'utf8' });
    const out = `${run.stdout}${run.stderr}`;
    assert.equal(run.status, 1, out);
    assert.match(out, /garden\/no-double-cast rose from 0 to 1/u);
  } finally {
    rmSync(links, { recursive: true, force: true });
    r.done();
  }
});

// Catches: oxlint started as node_modules/.bin/oxlint on Windows, where only the .cmd beside it can be started, so every lint ends in "oxlint gave no JSON" (#16386); no Windows runner checks it.
test(
  'on Windows the ratchet and the kit ceilings start oxlint through its .cmd shim',
  { skip: process.platform === 'win32' && 'the real shim runs here' },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'lint-ratchet-win-'));
    const platform = Object.getOwnPropertyDescriptor(process, 'platform');
    const comspec = process.env.comspec;
    t.after(() => {
      Object.defineProperty(process, 'platform', platform);
      if (comspec === undefined) delete process.env.comspec;
      else process.env.comspec = comspec;
      rmSync(dir, { recursive: true, force: true });
    });
    const shell = join(dir, 'shell');
    const answer = { diagnostics: [{ code: 'garden(no-raw-control)', filename: 'src\\a.ts', message: 'm' }] };
    writeFileSync(shell, `#!/bin/sh\nprintf '%s\\n' "$2" >> '${dir}/asked'\nprintf '%s' '${JSON.stringify(answer)}'\n`);
    chmodSync(shell, 0o755);
    process.env.comspec = shell;
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });

    const oxlint = join(dir, 'node_modules', '.bin', 'oxlint');
    const started = (lint) => {
      let found;
      assert.doesNotThrow(() => (found = lint()), 'oxlint did not start');
      return found;
    };
    const once = { 'garden/no-raw-control': { 'src/a.ts': 1 } };
    assert.deepEqual(
      started(() => lintSide({ 'src/a b.ts': '' }, {}, join(dir, 'head'), oxlint)),
      once,
    );
    assert.deepEqual(
      started(() => wholeTree(oxlint, ['garden/no-raw-control'], dir)).map((f) => f.file),
      ['src/a.ts'],
    );
    assert.deepEqual(started(() => countTree(dir))['garden/no-raw-control'], once['garden/no-raw-control']);

    const asked = readFileSync(join(dir, 'asked'), 'utf8').trim().split('\n');
    assert.equal(asked.length, 3);
    for (const command of asked) assert.match(command, /\\node_modules\\\.bin\\oxlint\.cmd"? -c \.oxlintrc\.json --format json/u);
    assert.match(asked[0], / "src\/a b\.ts"$/u);
  },
);

test('adding one and removing one in a touched file passes', skip, () => {
  const r = repo(ENFORCING);
  try {
    const { code, out } = r.pr({
      'src/a.ts': `export const n = Number("1") + 1;\nexport function moved() {\n  return ("x" as unknown as number) * 2;\n}\nexport const m = ("2" as unknown as number);\n`,
    });
    assert.equal(code, 0, out);
    assert.match(out, /garden\/no-double-cast \| 2 \| 2 \| held/u);
  } finally {
    r.done();
  }
});

test("switching the rule off in the pull request's own .oxlintrc.json still fails: main's config judges it", skip, () => {
  const r = repo(ENFORCING);
  try {
    const { code, out } = r.pr({
      '.oxlintrc.json': { ...CONFIG, rules: { ...CONFIG.rules, 'garden/no-double-cast': 'off' } },
      'src/b.ts': CAST,
    });
    assert.equal(code, 1, out);
    assert.match(out, /garden\/no-double-cast rose/u);
  } finally {
    r.done();
  }
});

test('a function moved from one file to a new one does not fail', skip, () => {
  const r = repo(ENFORCING);
  try {
    const { code, out } = r.pr({
      'src/a.ts': CAST,
      'src/c.ts': 'export function moved() {\n  return ("x" as unknown as number) * 2;\n}\n',
    });
    assert.equal(code, 0, out);
  } finally {
    r.done();
  }
});

test('no rule only prints: a printOnly key left in ratchet.json does not excuse a rise', skip, () => {
  const r = repo({ printOnly: { 'garden/no-double-cast': 'a planted reason' } });
  try {
    const { code, out } = r.pr({ 'src/b.ts': CAST });
    assert.equal(code, 1, out);
    assert.match(out, /FAILS: \+1/u);
  } finally {
    r.done();
  }
});

test("main's ratchet.json fails a new fixed wait in a journey and in a unit test, and one silenced with a reason", skip, () => {
  const starts = JSON.parse(readFileSync(join(ROOT, 'tooling', 'lint', 'ratchet.json'), 'utf8'));
  const waits = { 'garden/no-wait-for-timeout': 'error', 'garden/no-real-clock-wait-in-tests': 'error' };
  const r = repo(starts, { ...CONFIG, rules: { ...CONFIG.rules, ...waits } });
  try {
    const failed = r.pr({
      'apps/customer/tests/real-app/x.pw.mjs': 'export async function t(page) {\n  await page.waitForTimeout(61_000);\n}\n',
      'src/x.test.ts': 'export async function t() {\n  await new Promise((r) => setTimeout(r, 50));\n}\n',
    });
    assert.equal(failed.code, 1, failed.out);
    assert.match(failed.out, /garden\/no-wait-for-timeout rose from 0 to 1/u);
    assert.match(failed.out, /garden\/no-real-clock-wait-in-tests rose from 0 to 1/u);
    assert.match(
      failed.out,
      /agePast \(the test-age helper in apps\/customer\/tests\/real-app; a service with TEST_AGE_DOOR in tooling\/scripts\/local-stack-services has the door/u,
    );
  } finally {
    r.done();
  }
  const k = repo(starts, { ...CONFIG, rules: { ...CONFIG.rules, ...waits } });
  try {
    const silenced = k.pr({
      'apps/customer/tests/real-app/y.pw.mjs':
        'export async function t(page) {\n  // oxlint-disable-next-line garden/no-wait-for-timeout -- proves no second toast arrives\n  await page.waitForTimeout(500);\n}\n',
    });
    assert.equal(silenced.code, 1, silenced.out);
    assert.match(silenced.out, /suppression\/garden\/no-wait-for-timeout rose from 0 to 1/u);
  } finally {
    k.done();
  }
});

test('a copy rule fails a planted promise in the Trade lane', skip, () => {
  const r = repo(ENFORCING);
  try {
    const { code, out } = r.pr({ 'apps/customer/src/features/trade/screen/x/copy.ts': "export const a = { title: 'Coming soon' };\n" });
    assert.equal(code, 1, out);
    assert.match(out, /garden\/no-promise-copy rose from 0 to 1/u);
  } finally {
    r.done();
  }
});

test('one rule with several kinds: a removed copy of one kind never pays for an added copy of another', skip, () => {
  const svc = 'services/svc-x/src/x.ts';
  const r = repo(
    ENFORCING,
    { ...CONFIG, rules: { 'garden/use-shared-helper': 'error' } },
    { [svc]: 'export const get = (u: string) => fetch(u);\n' },
  );
  try {
    const same = r.pr({ [svc]: 'export const get = (u: string) => fetch(`${u}/v2`);\n' });
    assert.equal(same.code, 0, same.out);
    const { code, out } = r.pr({ [svc]: 'export const SCALE = 10n ** 18n;\n' });
    assert.equal(code, 1, out);
    assert.match(out, /garden\/use-shared-helper\[local-scale\] rose from 0 to 1/u);
  } finally {
    r.done();
  }
});

test('the verdict: names and sums', () => {
  assert.equal(ruleOf({ code: 'garden(no-double-cast)' }), 'garden/no-double-cast');
  assert.equal(
    ruleOf({ code: 'garden(use-shared-helper)', message: '[local-scale] local `10n ** 18n` scale: import the scale' }),
    'garden/use-shared-helper[local-scale]',
  );
  assert.equal(ruleOf({ code: 'garden(no-double-cast)', message: '`as unknown as` turns type checking off' }), 'garden/no-double-cast');
  assert.equal(ruleOf({ message: 'Unused oxlint-disable directive (no problems were reported).' }), 'unused-suppression');
  const v = compare({ 'a/b': { f: 1 } }, { 'a/b': { f: 1, g: 1 } }, {});
  assert.equal(v.failing.length, 1);
  assert.deepEqual(v.failing[0].files, ['g'], 'only the file that rose');
  assert.equal(compare({ 'a/b': { f: 2 } }, { 'a/b': { g: 1 } }, {}).failing.length, 0, 'a fall passes');
});

test('a rule that replaced a test of added files fails in an added file even when a removal pays for it', skip, () => {
  const r = repo({ failInAddedFiles: ['garden/no-double-cast'] });
  try {
    const { code, out } = r.pr({ 'src/a.ts': 'export const n = Number("1") + 1;\n', 'src/b.ts': CAST });
    assert.equal(code, 1, out);
    assert.match(out, /garden\/no-double-cast fires in file\(s\) this change adds \(src\/b\.ts\)/u);
  } finally {
    r.done();
  }
});

const REAL_CONFIG = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
const REAL_STARTS = JSON.parse(readFileSync(join(ROOT, 'tooling', 'lint', 'ratchet.json'), 'utf8'));
const OLD = 'services/svc-x/src/old.ts';
const OLD_TEXT =
  'export function old(a: number, b: number, c: number, d: number) {\n  console.log(a);\n  const m = new Map<number, number>();\n  return (m.get(b)! + c + d) as number;\n}\n';
for (const [rule, line, fix] of [
  ['eslint/no-console', 'export function f() {\n  console.log("x");\n}\n', /fix: log through the service's structured logger/u],
  [
    'eslint/max-params',
    'export function f(a: number, b: number, c: number, d: number) {\n  return a + b + c + d;\n}\n',
    /fix: take one object of named fields/u,
  ],
  [
    'typescript/consistent-type-assertions',
    'export const f = (v: unknown) => v as string;\n',
    /fix: don't cast: parse the value at its boundary.*`satisfies T`/u,
  ],
  ['typescript/no-non-null-assertion', 'export const f = (m: Map<string, number>) => m.get("a")!;\n', /fix: don't assert with `!`/u],
]) {
  test(`${rule}: a new finding in a touched service file fails and names the fix; an untouched file's old ones do not`, skip, () => {
    const r = repo(REAL_STARTS, REAL_CONFIG, { [OLD]: OLD_TEXT });
    try {
      const clean = r.pr({ 'services/svc-x/src/new.ts': 'export const ok = 1;\n' });
      assert.equal(clean.code, 0, clean.out);
      const { code, out } = r.pr({ 'services/svc-x/src/new.ts': line });
      assert.equal(code, 1, out);
      assert.match(out, new RegExp(`${rule.replace('/', '\\/')} rose from 0 to 1`, 'u'));
      assert.match(out, fix);
      const inTest = r.pr({ 'services/svc-x/src/new.ts': 'export const ok = 1;\n', 'services/svc-x/src/new.test.ts': line });
      assert.equal(inTest.code, 0, `${rule} stays off in tests: ${inTest.out}`);
    } finally {
      r.done();
    }
  });
}

test('a new suppression in a touched product file fails like the finding it silences; old ones do not', skip, () => {
  const silenced = 'services/svc-x/src/s.ts';
  const r = repo(REAL_STARTS, REAL_CONFIG, { [silenced]: '// oxlint-disable-next-line no-console -- kept\nconsole.log(1);\n' });
  try {
    const held = r.pr({ [silenced]: '// oxlint-disable-next-line no-console -- kept\nconsole.log(2);\n' });
    assert.equal(held.code, 0, held.out);
    const { code, out } = r.pr({
      'services/svc-x/src/new.ts': 'export function f() {\n  // oxlint-disable-next-line no-console -- quiet\n  console.log("x");\n}\n',
    });
    assert.equal(code, 1, out);
    assert.match(out, /suppression\/no-console rose from 1 to 2/u);
    assert.match(out, /services\/svc-x\/src\/new\.ts:2 {2}a suppression silences this rule here/u);
    assert.match(out, /fix: fix the finding instead of silencing it/u);
  } finally {
    r.done();
  }
});

test('suppressions: names, lines and the test-file door', () => {
  assert.deepEqual(
    suppressionsOf(
      'a\n// oxlint-disable-next-line react-hooks/exhaustive-deps -- why\n/* eslint-disable @typescript-eslint/no-explicit-any, no-console */\n// eslint-disable-line\n',
    ),
    [
      { rule: 'suppression/react-hooks/exhaustive-deps', line: 2 },
      { rule: 'suppression/typescript/no-explicit-any', line: 3 },
      { rule: 'suppression/no-console', line: 3 },
      { rule: 'suppression/(every rule)', line: 4 },
    ],
  );
  assert.ok(TEST_FILE.test('services/a/src/x.test.ts') && TEST_FILE.test('apps/customer/tests/real-app/j.pw.mjs'));
  assert.ok(!TEST_FILE.test('services/svc-bank/src/partner/test-partner.ts'), 'a TEST stand-in is product code');
  assert.ok(countedIn('services/a/src/x.ts', 'suppression/no-console'));
  assert.ok(countedIn('services/a/src/x.test.ts', 'suppression/garden/no-source-text-test'));
  assert.ok(countedIn('services/a/src/x.test.ts', 'suppression/(every rule)'));
  assert.ok(!countedIn('services/a/src/x.test.ts', 'suppression/no-console'));
});

const OFF = ['oxlint', 'disable'].join('-');
test('a new suppression of a garden rule, or a bare disable, in a test file fails; other test-file suppressions stay free', skip, () => {
  const oldTest = 'services/svc-x/src/router.test.ts';
  const r = repo(REAL_STARTS, REAL_CONFIG, { [oldTest]: "import { test } from 'node:test';\ntest('a', () => {});\n" });
  try {
    const named = r.pr({
      [oldTest]:
        "import { test } from 'node:test';\nimport { readFileSync } from 'node:fs';\ntest('a', () => {\n" +
        `  // ${OFF}-next-line garden/no-source-text-test -- reads it\n` +
        "  readFileSync('services/svc-x/src/router.ts', 'utf8');\n});\n",
    });
    assert.equal(named.code, 1, named.out);
    assert.match(named.out, /suppression\/garden\/no-source-text-test rose from 0 to 1/u);
    assert.match(named.out, /services\/svc-x\/src\/router\.test\.ts:4 {2}a suppression silences this rule here/u);
    const bare = r.pr({
      [oldTest]: "import { test } from 'node:test';\ntest('a', () => {});\n",
      'apps/customer/src/features/pay/inner.test.tsx': `/* ${OFF} */\nimport { x } from '../trade/inside';\nexport const y = x;\n`,
    });
    assert.equal(bare.code, 1, bare.out);
    assert.match(bare.out, /suppression\/\(every rule\) rose from 0 to 1/u);
    const other = r.pr({
      'apps/customer/src/features/pay/inner.test.tsx': `// ${OFF}-next-line no-debugger -- stops here on purpose\ndebugger;\n`,
    });
    assert.equal(other.code, 0, other.out);
  } finally {
    r.done();
  }
});

const QUIET = `// oxlint-${'disable'}-next-line garden/no-double-cast -- the reason it stays`;
const WITHOUT_CAST = { ...CONFIG, rules: { 'garden/no-promise-copy': 'error' } };

test('the rules a config turns on, and the ones a change adds', () => {
  const head = {
    rules: { 'no-console': 'error', 'typescript/no-explicit-any': ['error'], 'garden/x': 'off' },
    overrides: [{ files: ['a/**'], rules: { '@typescript-eslint/no-non-null-assertion': 'error' } }],
  };
  assert.deepEqual([...enabledRules(head)].sort(), ['eslint/no-console', 'typescript/no-explicit-any', 'typescript/no-non-null-assertion']);
  assert.deepEqual(newRules({ rules: { 'no-console': 'warn' } }, head), ['typescript/no-explicit-any', 'typescript/no-non-null-assertion']);
  assert.deepEqual(newRules(head, { rules: {} }), []);
});

test('turning on a rule whose old cases are left on main fails and names them', skip, () => {
  const r = repo(ENFORCING, WITHOUT_CAST);
  try {
    const { code, out } = r.pr({ '.oxlintrc.json': CONFIG });
    assert.equal(code, 1, out);
    assert.match(out, /turns on garden\/no-double-cast; the whole tree at the head holds 2 finding/u);
    assert.match(out, /a rule lands at zero findings/u);
    assert.match(out, /src\/a\.ts:1 {2}garden\/no-double-cast/u);
  } finally {
    r.done();
  }
});

test('turning on a rule with every old case fixed, or given a reasoned suppression, in the same change passes', skip, () => {
  for (const a of [
    'export const n = Number("1") + 1;\nexport function moved() {\n  return Number("x") * 2;\n}\n',
    `${QUIET}\n${CAST}export function moved() {\n  ${QUIET}\n  return ("x" as unknown as number) * 2;\n}\n`,
  ]) {
    const r = repo(ENFORCING, WITHOUT_CAST);
    try {
      const { code, out } = r.pr({ '.oxlintrc.json': CONFIG, 'src/a.ts': a });
      assert.equal(code, 0, out);
      assert.match(out, /the whole tree at the head holds 0 finding/u);
    } finally {
      r.done();
    }
  }
});

test('a rule main turned on after the branch began is not new here: its fresh suppressions fail as any suppression does', skip, () => {
  const r = repo(ENFORCING, WITHOUT_CAST);
  try {
    r.git('checkout', '-q', 'main');
    r.write({ '.oxlintrc.json': CONFIG });
    r.git('commit', '-q', '--no-verify', '-am', 'main turns the rule on');
    r.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    r.git('checkout', '-q', 'pr');
    const { code, out } = r.pr({ '.oxlintrc.json': CONFIG, 'src/b.ts': `${QUIET}\n${CAST}` });
    assert.equal(code, 1, out);
    assert.match(out, /suppression\/garden\/no-double-cast rose from 0 to 1/u);
    assert.doesNotMatch(out, /this change turns on/u);
  } finally {
    r.done();
  }
});

const casts = (k) => Array.from({ length: k }, (_, i) => `export const n${i} = ("1" as unknown as number) + 1;\n`).join('');

function mainDeletes(r, path, date) {
  r.git('checkout', '-q', 'main');
  r.write({ [path]: null });
  r.git('add', '-A');
  r.git('commit', '-q', '--no-verify', ...(date ? [`--date=${date}`] : []), '-m', 'a purge deletes a test');
  r.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  r.git('checkout', '-q', '-B', 'pr');
}

// Catches: a restore window that excuses the restored file's new findings too (a base read at the head, or every rule
// skipped for it): the ratchet would let a restore smuggle in fresh casts, and no type, schema or other test reads its base side.
test('a test main deleted lately comes back with the findings it had; one more fails (project-state#4594)', skip, () => {
  const r = repo(ENFORCING, CONFIG, { 'src/old.test.ts': casts(2) });
  try {
    mainDeletes(r, 'src/old.test.ts');
    const back = r.pr({ 'src/old.test.ts': casts(2) });
    assert.equal(back.code, 0, back.out);
    const more = r.pr({ 'src/old.test.ts': casts(3) });
    assert.equal(more.code, 1, more.out);
    assert.match(more.out, /garden\/no-double-cast/);
  } finally {
    r.done();
  }
});

// Catches: a window that never closes, or a file main never held read as a restore: any new file could then carry
// findings unjudged; only this repository-level run of the script sees which base the file is read at.
test('a file main deleted over 90 days ago, or never held, is judged as added', skip, () => {
  const r = repo(ENFORCING, CONFIG, { 'src/old.test.ts': CAST });
  try {
    mainDeletes(r, 'src/old.test.ts', '200 days ago');
    const old = r.pr({ 'src/old.test.ts': CAST });
    assert.equal(old.code, 1, old.out);
    const fresh = r.pr({ 'src/never.test.ts': CAST });
    assert.equal(fresh.code, 1, fresh.out);
  } finally {
    r.done();
  }
});

// Catches: restoredFiles pairing a modified, deleted, unrestored or product file with an old base, which would judge it against
// the wrong version; types can't tell one path's base ref from another's.
test('restoredFiles: only an added test file main deleted in the window reads its base from before the deletion', async () => {
  const { restoredFiles } = await import('./lint-ratchet.mjs');
  const files = [
    { base: 'a.ts', head: 'a.ts' },
    { base: null, head: 'back.test.ts' },
    { base: null, head: 'new.ts' },
    { base: 'gone.ts', head: null },
  ];
  assert.deepEqual(
    restoredFiles(files, (p) => (p === 'back.test.ts' ? 'abc' : null)),
    [
      { base: 'a.ts', head: 'a.ts' },
      { base: 'back.test.ts', head: 'back.test.ts', baseRef: 'abc^' },
      { base: null, head: 'new.ts' },
      { base: 'gone.ts', head: null },
    ],
  );
});
