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
import { lintSide, mainRef, oxlintThreadArgs, wholeTree } from './lint-ratchet.mjs';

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
    pr(files, env = ENV) {
      write(files);
      git('add', '-A');
      git('commit', '-q', '--no-verify', '-m', 'pr');
      const run = spawnSync(process.execPath, [SCRIPT], { cwd: dir, env, encoding: 'utf8' });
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

test('oxlintThreadArgs bounds oxlint threads off CI and keeps CI unbounded', () => {
  assert.deepEqual(oxlintThreadArgs({ CI: 'true' }), []);
  assert.deepEqual(oxlintThreadArgs({ CI: '1', INTAFACED_LOCAL_JOBS: '2', OXLINT_THREADS: '4' }), []);
  assert.deepEqual(oxlintThreadArgs({}), ['--threads=2']);
  assert.deepEqual(oxlintThreadArgs({ OXLINT_THREADS: '', INTAFACED_LOCAL_JOBS: '' }), ['--threads=2']);
  assert.deepEqual(oxlintThreadArgs({ INTAFACED_LOCAL_JOBS: '2' }), ['--threads=1']);
  assert.deepEqual(oxlintThreadArgs({ INTAFACED_LOCAL_JOBS: '1' }), ['--threads=1']);
  assert.deepEqual(oxlintThreadArgs({ OXLINT_THREADS: '4' }), ['--threads=4']);
  assert.deepEqual(oxlintThreadArgs({ OXLINT_THREADS: '3', INTAFACED_LOCAL_JOBS: '2' }), ['--threads=3']);
  assert.throws(() => oxlintThreadArgs({ OXLINT_THREADS: '0' }), /OXLINT_THREADS must be a whole number/);
  assert.throws(() => oxlintThreadArgs({ OXLINT_THREADS: 'abc' }), /OXLINT_THREADS must be a whole number/);
  assert.throws(() => oxlintThreadArgs({ INTAFACED_LOCAL_JOBS: '0' }), /INTAFACED_LOCAL_JOBS must be a whole number/);
});

test('lintSide and wholeTree forward bounded --threads off CI and omit it on CI', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lint-ratchet-threads-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const logFile = join(root, 'argv.json');
  const script = join(root, 'fake-oxlint.mjs');
  writeFileSync(
    script,
    `#!${process.execPath}\nimport { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(logFile)}, JSON.stringify(process.argv.slice(2)));\nprocess.stdout.write(JSON.stringify({ diagnostics: [] }));\n`,
  );
  chmodSync(script, 0o755);
  const bin =
    process.platform === 'win32'
      ? (() => {
          const cmd = join(root, 'fake-oxlint.cmd');
          writeFileSync(cmd, `@"${process.execPath}" "${script}" %*\r\n`);
          return cmd;
        })()
      : script;

  const saved = { CI: process.env.CI, INTAFACED_LOCAL_JOBS: process.env.INTAFACED_LOCAL_JOBS, OXLINT_THREADS: process.env.OXLINT_THREADS };
  const setEnv = (next) => {
    for (const k of ['CI', 'INTAFACED_LOCAL_JOBS', 'OXLINT_THREADS']) {
      if (next[k] === undefined) delete process.env[k];
      else process.env[k] = next[k];
    }
  };
  const readArgs = () => JSON.parse(readFileSync(logFile, 'utf8'));

  try {
    for (const [env, expected] of [
      [{}, '--threads=2'],
      [{ INTAFACED_LOCAL_JOBS: '2' }, '--threads=1'],
      [{ OXLINT_THREADS: '3', INTAFACED_LOCAL_JOBS: '2' }, '--threads=3'],
      [{ CI: 'true', INTAFACED_LOCAL_JOBS: '2' }, null],
    ]) {
      setEnv(env);
      lintSide({ 'src/a.ts': 'export const a = 1;\n' }, { rules: {} }, join(root, 'side'), bin);
      const sideArgs = readArgs();
      if (expected) assert.equal(sideArgs.includes(expected), true, `lintSide args: ${sideArgs.join(' ')}`);
      else
        assert.equal(
          sideArgs.some((a) => a.startsWith('--threads')),
          false,
          `lintSide args on CI: ${sideArgs.join(' ')}`,
        );

      wholeTree(bin, [], root);
      const treeArgs = readArgs();
      if (expected) assert.equal(treeArgs.includes(expected), true, `wholeTree args: ${treeArgs.join(' ')}`);
      else
        assert.equal(
          treeArgs.some((a) => a.startsWith('--threads')),
          false,
          `wholeTree args on CI: ${treeArgs.join(' ')}`,
        );
    }
  } finally {
    setEnv(saved);
  }
});

test('real oxlint runs cleanly off CI with bounded --threads (default and INTAFACED_LOCAL_JOBS)', skip, () => {
  const localEnv = Object.fromEntries(
    Object.entries(ENV).filter(([k]) => k !== 'CI' && k !== 'INTAFACED_LOCAL_JOBS' && k !== 'OXLINT_THREADS'),
  );
  const r = repo(ENFORCING);
  try {
    const unboundedLocal = r.pr({ 'src/clean.ts': 'export const ok = 1;\n' }, localEnv);
    assert.equal(unboundedLocal.code, 0, unboundedLocal.out);
    const sharedBox = r.pr({ 'src/clean2.ts': 'export const ok = 2;\n' }, { ...localEnv, INTAFACED_LOCAL_JOBS: '2' });
    assert.equal(sharedBox.code, 0, sharedBox.out);
  } finally {
    r.done();
  }
});

test('mainRef skips local git fetch when origin main was fetched within TTL, but still fetches when stale or in CI', () => {
  const r = repo(ENFORCING);
  try {
    const mainSha = r.git('rev-parse', 'origin/main').trim();
    r.git('remote', 'add', 'origin', join(r.dir, 'missing-remote.git'));
    const fh = join(r.dir, '.git', 'FETCH_HEAD');
    writeFileSync(fh, `${mainSha}\t\tbranch 'main' of https://example.invalid/repo\n`);
    const now = Date.now();
    assert.equal(mainRef({ cwd: r.dir, env: {}, now }), mainSha);
    assert.equal(mainRef({ cwd: r.dir, env: {}, now: now + 120_000 }), null);
    assert.equal(mainRef({ cwd: r.dir, env: { CI: 'true' }, now }), null);
    writeFileSync(fh, `${mainSha}\t\tbranch 'other' of https://example.invalid/repo\n`);
    assert.equal(mainRef({ cwd: r.dir, env: {}, now }), null);
  } finally {
    r.done();
  }
});
