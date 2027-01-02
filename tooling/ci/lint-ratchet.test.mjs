// The lint ratchet on planted pull requests in a throwaway repository: a rise fails and names the rule, a rise paid for
// in the same file passes, a change that switches the rule off in its own .oxlintrc.json is still judged by main's, a
// moved function passes, only the code style that STYLE names prints and stops nobody until the launch (a printOnly key left in ratchet.json excuses nothing), a new fixed wait
// fails under main's own ratchet.json, and a rule that replaced a test of added files fails there.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  changedFiles,
  lintSide,
  lintSidePlan,
  NO_VERDICT,
  oxlintHere,
  oxlintThreadArgs,
  readBlobs,
  RED,
  resolveCommit,
  rulesFrom,
  STYLE,
  validateRulesDir,
  wholeTree,
} from './lint-ratchet.mjs';
import { building } from './phase.mjs';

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

const gitIn =
  (dir) =>
  (...args) =>
    execFileSync('git', args, { cwd: dir, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const writeIn = (dir) => (files) => {
  for (const [path, text] of Object.entries(files)) {
    if (text === null) {
      rmSync(join(dir, path));
      continue;
    }
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), typeof text === 'string' ? text : JSON.stringify(text, null, 2));
  }
};
const start = (command, args, dir, env) =>
  new Promise((done) => {
    execFile(command, args, { cwd: dir, env, encoding: 'utf8' }, (err, stdout, stderr) =>
      done({ code: err ? err.code : 0, out: `${stdout}${stderr}` }),
    );
  });

// A repository with the same main is built once; every test gets a copy of its own.
const made = new Map();
const remove = (dir) => rm(dir, { recursive: true, force: true });
after(() => Promise.all([...made.values()].map(remove)));
function madeOnce(starts, config, onMain) {
  const key = JSON.stringify([starts, config, onMain]);
  if (made.has(key)) return made.get(key);
  const dir = mkdtempSync(join(tmpdir(), 'lint-ratchet-main-'));
  made.set(key, dir);
  const git = gitIn(dir);
  git('init', '-q', '-b', 'main', '--template=');
  appendFileSync(join(dir, '.git', 'config'), '[user]\n\temail = test@example.invalid\n\tname = test\n[commit]\n\tgpgsign = false\n');
  cpSync(join(ROOT, 'tooling', 'lint', 'oxlint-plugin-garden'), join(dir, 'tooling', 'lint', 'oxlint-plugin-garden'), { recursive: true });
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
  writeIn(dir)({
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
  return dir;
}

function copyOf(from) {
  const dir = mkdtempSync(join(tmpdir(), 'lint-ratchet-'));
  cpSync(from, dir, { recursive: true, verbatimSymlinks: true });
  const git = gitIn(dir);
  const write = writeIn(dir);
  return {
    async pr(files, env = ENV) {
      write(files);
      for (const args of [
        ['add', '-A'],
        ['commit', '-q', '--no-verify', '-m', 'pr'],
      ]) {
        const { code, out } = await start('git', args, dir, ENV);
        assert.equal(code, 0, `git ${args[0]}: ${out}`);
      }
      return start(process.execPath, [SCRIPT], dir, env);
    },
    dir,
    git,
    write,
    done: () => remove(dir),
  };
}
const repo = (starts, config = CONFIG, onMain = {}) => copyOf(madeOnce(starts, config, onMain));
const ENFORCING = {};

// Each test has a repository of its own and mostly waits for the script it starts, so they go side by side.
describe('the lint ratchet', { concurrency: 8 }, () => {
  test('a pull request adding one `as unknown as` fails and names the rule', skip, async () => {
    const r = repo(ENFORCING);
    try {
      const { code, out } = await r.pr({ 'src/b.ts': CAST });
      assert.equal(code, 1, out);
      assert.match(out, /garden\/no-double-cast rose from 0 to 1/u);
      assert.match(out, /src\/b\.ts:1 {2}`as unknown as` turns type checking off here: narrow with a type guard/u);
    } finally {
      await r.done();
    }
  });

  test('adding one and removing one in a touched file passes', skip, async () => {
    const r = repo(ENFORCING);
    try {
      const { code, out } = await r.pr({
        'src/a.ts': `export const n = Number("1") + 1;\nexport function moved() {\n  return ("x" as unknown as number) * 2;\n}\nexport const m = ("2" as unknown as number);\n`,
      });
      assert.equal(code, 0, out);
      assert.match(out, /garden\/no-double-cast \| 2 \| 2 \| held/u);
    } finally {
      await r.done();
    }
  });

  test("switching the rule off in the pull request's own .oxlintrc.json still fails: main's config judges it", skip, async () => {
    const r = repo(ENFORCING);
    try {
      const { code, out } = await r.pr({
        '.oxlintrc.json': { ...CONFIG, rules: { ...CONFIG.rules, 'garden/no-double-cast': 'off' } },
        'src/b.ts': CAST,
      });
      assert.equal(code, 1, out);
      assert.match(out, /garden\/no-double-cast rose/u);
    } finally {
      await r.done();
    }
  });

  test('a function moved from one file to a new one does not fail', skip, async () => {
    const r = repo(ENFORCING);
    try {
      const { code, out } = await r.pr({
        'src/a.ts': CAST,
        'src/c.ts': 'export function moved() {\n  return ("x" as unknown as number) * 2;\n}\n',
      });
      assert.equal(code, 0, out);
    } finally {
      await r.done();
    }
  });

  const REAL_CONFIG = JSON.parse(readFileSync(join(ROOT, '.oxlintrc.json'), 'utf8'));
  const REAL_STARTS = JSON.parse(readFileSync(join(ROOT, 'tooling', 'lint', 'ratchet.json'), 'utf8'));
  const OLD = 'services/svc-x/src/old.ts';
  const OLD_TEXT =
    'export function old(a: number, b: number, c: number, d: number) {\n  console.log(a);\n  const m = new Map<number, number>();\n  return (m.get(b)! + c + d) as number;\n}\n';
  const FAULTS = [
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
  ];
  // What the four rules must let pass is judged once for all of them: a pull request with nothing to find, and on a copy of
  // it one test file with each rule's fault, which passes only when every one of them stays off there.
  const once = (work) => {
    let answer;
    return () => (answer ??= work());
  };
  const clean = once(async () => {
    const r = repo(REAL_STARTS, REAL_CONFIG, { [OLD]: OLD_TEXT });
    made.set('clean', r.dir);
    return { ...(await r.pr({ 'services/svc-x/src/new.ts': 'export const ok = 1;\n' })), dir: r.dir };
  });
  const faultsInTests = once(async () => {
    const r = copyOf((await clean()).dir);
    made.set('faults in tests', r.dir);
    return r.pr(Object.fromEntries(FAULTS.map(([, line], i) => [`services/svc-x/src/new-${i}.test.ts`, line])));
  });
  for (const [rule, line, fix] of FAULTS) {
    test(
      `${rule}: a new finding in a touched service file fails and names the fix; an untouched file's old ones do not`,
      skip,
      async () => {
        const before = await clean();
        assert.equal(before.code, 0, before.out);
        const r = copyOf(before.dir);
        try {
          const { code, out } = await r.pr({ 'services/svc-x/src/new.ts': line });
          if (building && rule in STYLE) {
            assert.equal(code, 0, out);
            assert.ok(out.includes(`| ${rule} | 0 | 1 | rose 1 in services/svc-x/src/new.ts: code style`), out);
          } else {
            assert.equal(code, 1, out);
            assert.match(out, new RegExp(`${rule.replace('/', '\\/')} rose from 0 to 1`, 'u'));
            assert.match(out, fix);
          }
          const inTest = await faultsInTests();
          assert.equal(inTest.code, 0, `${rule} and the other three stay off in tests: ${inTest.out}`);
        } finally {
          await r.done();
        }
      },
    );
  }

  test('a new suppression in a touched product file fails like the finding it silences; old ones do not', skip, async () => {
    const silenced = 'services/svc-x/src/s.ts';
    const r = repo(REAL_STARTS, REAL_CONFIG, { [silenced]: '// oxlint-disable-next-line no-console -- kept\nconsole.log(1);\n' });
    try {
      const held = await r.pr({ [silenced]: '// oxlint-disable-next-line no-console -- kept\nconsole.log(2);\n' });
      assert.equal(held.code, 0, held.out);
      const { code, out } = await r.pr({
        'services/svc-x/src/new.ts': 'export function f() {\n  // oxlint-disable-next-line no-console -- quiet\n  console.log("x");\n}\n',
      });
      assert.equal(code, 1, out);
      assert.match(out, /suppression\/no-console rose from 1 to 2/u);
      assert.match(out, /services\/svc-x\/src\/new\.ts:2 {2}a suppression silences this rule here/u);
      assert.match(out, /fix: fix the finding instead of silencing it/u);
    } finally {
      await r.done();
    }
  });

  const OFF = ['oxlint', 'disable'].join('-');
  test(
    'a new suppression of a garden rule, or a bare disable, in a test file fails; other test-file suppressions stay free',
    skip,
    async () => {
      const oldTest = 'services/svc-x/src/router.test.ts';
      const r = repo(REAL_STARTS, REAL_CONFIG, { [oldTest]: "import { test } from 'node:test';\ntest('a', () => {});\n" });
      try {
        const named = await r.pr({
          [oldTest]:
            "import { test } from 'node:test';\nimport { readFileSync } from 'node:fs';\ntest('a', () => {\n" +
            `  // ${OFF}-next-line garden/no-source-text-test -- reads it\n` +
            "  readFileSync('services/svc-x/src/router.ts', 'utf8');\n});\n",
        });
        assert.equal(named.code, 1, named.out);
        assert.match(named.out, /suppression\/garden\/no-source-text-test rose from 0 to 1/u);
        assert.match(named.out, /services\/svc-x\/src\/router\.test\.ts:4 {2}a suppression silences this rule here/u);
        const bare = await r.pr({
          [oldTest]: "import { test } from 'node:test';\ntest('a', () => {});\n",
          'apps/customer/src/features/pay/inner.test.tsx': `/* ${OFF} */\nimport { x } from '../trade/inside';\nexport const y = x;\n`,
        });
        assert.equal(bare.code, 1, bare.out);
        assert.match(bare.out, /suppression\/\(every rule\) rose from 0 to 1/u);
        const other = await r.pr({
          'apps/customer/src/features/pay/inner.test.tsx': `// ${OFF}-next-line no-debugger -- stops here on purpose\ndebugger;\n`,
        });
        assert.equal(other.code, 0, other.out);
      } finally {
        await r.done();
      }
    },
  );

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
    const logFile = join(root, 'argv.txt');
    // The stand-in linter writes down its arguments, one to a line, and reports nothing.
    const windows = process.platform === 'win32';
    const bin = join(root, windows ? 'fake-oxlint.cmd' : 'fake-oxlint');
    if (windows) {
      const script = join(root, 'fake-oxlint.mjs');
      writeFileSync(
        script,
        `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(logFile)}, process.argv.slice(2).join('\\n'));\nprocess.stdout.write('{"diagnostics":[]}');\n`,
      );
      writeFileSync(bin, `@"${process.execPath}" "${script}" %*\r\n`);
    } else {
      writeFileSync(bin, `#!/bin/sh\nprintf '%s\\n' "$@" > '${logFile}'\nprintf '{"diagnostics":[]}'\n`);
      chmodSync(bin, 0o755);
    }

    const saved = {
      CI: process.env.CI,
      INTAFACED_LOCAL_JOBS: process.env.INTAFACED_LOCAL_JOBS,
      OXLINT_THREADS: process.env.OXLINT_THREADS,
    };
    const setEnv = (next) => {
      for (const k of ['CI', 'INTAFACED_LOCAL_JOBS', 'OXLINT_THREADS']) {
        if (next[k] === undefined) delete process.env[k];
        else process.env[k] = next[k];
      }
    };
    const readArgs = () => readFileSync(logFile, 'utf8').trim().split('\n');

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

  test('real oxlint runs cleanly off CI with bounded --threads (default and INTAFACED_LOCAL_JOBS)', skip, async () => {
    const localEnv = Object.fromEntries(
      Object.entries(ENV).filter(([k]) => k !== 'CI' && k !== 'INTAFACED_LOCAL_JOBS' && k !== 'OXLINT_THREADS'),
    );
    const r = repo(ENFORCING);
    try {
      const unboundedLocal = await r.pr({ 'src/clean.ts': 'export const ok = 1;\n' }, localEnv);
      assert.equal(unboundedLocal.code, 0, unboundedLocal.out);
      const sharedBox = await r.pr({ 'src/clean2.ts': 'export const ok = 2;\n' }, { ...localEnv, INTAFACED_LOCAL_JOBS: '2' });
      assert.equal(sharedBox.code, 0, sharedBox.out);
    } finally {
      await r.done();
    }
  });

  test('lintSidePlan preserves peak thread budget: both sides at once only in CI, elsewhere one after the other', () => {
    assert.deepEqual(lintSidePlan({ CI: 'true' }, true), { parallel: true, threadArgs: [] });
    assert.deepEqual(lintSidePlan({ CI: 'true' }, false), { parallel: false, threadArgs: [] });
    assert.deepEqual(lintSidePlan({}, true), { parallel: false, threadArgs: ['--threads=2'] });
    assert.deepEqual(lintSidePlan({}, false), { parallel: false, threadArgs: ['--threads=2'] });
    assert.deepEqual(lintSidePlan({ INTAFACED_LOCAL_JOBS: '2' }, true), { parallel: false, threadArgs: ['--threads=1'] });
    assert.deepEqual(lintSidePlan({ INTAFACED_LOCAL_JOBS: '1' }, true), { parallel: false, threadArgs: ['--threads=1'] });
    assert.deepEqual(lintSidePlan({ OXLINT_THREADS: '4' }, true), { parallel: false, threadArgs: ['--threads=4'] });
    assert.deepEqual(lintSidePlan({ OXLINT_THREADS: '1' }, true), { parallel: false, threadArgs: ['--threads=1'] });
    assert.throws(() => lintSidePlan({ OXLINT_THREADS: '0' }, true), /OXLINT_THREADS must be a whole number/);
    assert.throws(() => lintSidePlan({ INTAFACED_LOCAL_JOBS: '0' }, true), /INTAFACED_LOCAL_JOBS must be a whole number/);
  });

  test('readBlobs batches multi-byte UTF-8 and missing specs in one git cat-file call', async () => {
    const r = repo(ENFORCING, CONFIG, { 'src/utf8.ts': 'export const msg = "✖ café — ok";\n' });
    try {
      const [present, missing, empty] = readBlobs(['main:src/utf8.ts', 'main:src/does-not-exist.ts', 'main:.gitignore'], r.dir);
      assert.equal(present, 'export const msg = "✖ café — ok";\n');
      assert.equal(missing, null);
      assert.equal(empty, 'node_modules\n');
      assert.deepEqual(readBlobs([], r.dir), []);
    } finally {
      await r.done();
    }
  });

  test('rulesFrom caches extracted rules by tree OID in git-common-dir, invalidates on rule changes, and atomically rebuilds corrupt caches', async () => {
    const r = repo(ENFORCING);
    const tmp1 = mkdtempSync(join(tmpdir(), 'rules-cache-1-'));
    const tmp2 = mkdtempSync(join(tmpdir(), 'rules-cache-2-'));
    try {
      const first = await rulesFrom('origin/main', tmp1, r.dir);
      assert.ok(first);
      assert.ok(first.cacheDir.startsWith(join(r.dir, '.git', 'intafaced-lint-rules')));
      assert.equal(existsSync(join(first.cacheDir, '.ready')), true);

      const second = await rulesFrom('origin/main', tmp2, r.dir);
      assert.equal(second.cacheDir, first.cacheDir);

      // Corrupt a cached plugin file (truncate to 0 bytes): validation must fail and rulesFrom must rebuild atomically.
      const pluginFile = join(first.cacheDir, 'tooling', 'lint', 'oxlint-plugin-garden', 'index.js');
      writeFileSync(pluginFile, '');
      assert.equal(validateRulesDir(first.cacheDir, JSON.parse(readFileSync(join(first.cacheDir, '.ready'), 'utf8'))), null);
      const rebuiltPlugin = await rulesFrom('origin/main', tmp2, r.dir);
      assert.equal(rebuiltPlugin.cacheDir, first.cacheDir);
      assert.ok(readFileSync(pluginFile, 'utf8').length > 0);

      // Delete .oxlintrc.json and corrupt .ready in cache: rulesFrom must still detect and rebuild.
      rmSync(join(first.cacheDir, '.oxlintrc.json'));
      writeFileSync(join(first.cacheDir, '.ready'), 'not-json');
      const rebuiltConfig = await rulesFrom('origin/main', tmp2, r.dir);
      assert.equal(rebuiltConfig.cacheDir, first.cacheDir);
      assert.equal(existsSync(join(first.cacheDir, '.oxlintrc.json')), true);

      // Changing main's rules moves to a new OID-keyed cache directory.
      r.git('checkout', '-q', 'main');
      r.write({ '.oxlintrc.json': { ...CONFIG, rules: { ...CONFIG.rules, 'eslint/no-debugger': 'error' } } });
      r.git('commit', '-q', '--no-verify', '-am', 'update rules');
      r.git('update-ref', 'refs/remotes/origin/main', 'HEAD');

      const third = await rulesFrom('origin/main', tmp2, r.dir);
      assert.notEqual(third.cacheDir, first.cacheDir);
      assert.equal(third.rawConfig.rules['eslint/no-debugger'], 'error');
    } finally {
      rmSync(tmp1, { recursive: true, force: true });
      rmSync(tmp2, { recursive: true, force: true });
      await r.done();
    }
  });

  test('lint-ratchet and rulesFrom fail closed on an unresolvable rules ref instead of treating it as missing config', async () => {
    const r = repo(ENFORCING);
    const tmp = mkdtempSync(join(tmpdir(), 'rules-missing-'));
    try {
      assert.throws(() => resolveCommit('refs/heads/does-not-exist', r.dir));
      await assert.rejects(() => rulesFrom('refs/heads/does-not-exist', tmp, r.dir));

      const out = spawnSync(process.execPath, [SCRIPT, '--rules-ref', 'refs/heads/does-not-exist'], {
        cwd: r.dir,
        env: ENV,
        encoding: 'utf8',
      });
      assert.equal(out.status, NO_VERDICT, `${out.stdout}${out.stderr}`);
      assert.match(`${out.stdout}${out.stderr}`, /cannot resolve rules ref refs\/heads\/does-not-exist/u);
      assert.doesNotMatch(`${out.stdout}${out.stderr}`, /nothing to judge with/u);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
      await r.done();
    }
  });

  // Catches: a test that comes back paying for nothing it had, and a new one that passes as if it had been there.
  test('a deleted test that comes back is judged by what it was, a new one by nothing', skip, async () => {
    const r = repo(ENFORCING, CONFIG, { 'src/old.test.ts': CAST });
    try {
      r.git('checkout', '-q', 'main');
      r.git('rm', '-q', 'src/old.test.ts');
      r.git('commit', '-q', '--no-verify', '-m', 'the test goes');
      r.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
      r.git('checkout', '-q', '-B', 'pr');
      const back = await r.pr({ 'src/old.test.ts': `// back\n${CAST}` });
      assert.equal(back.code, 0, back.out);
      const more = await r.pr({ 'src/old.test.ts': `${CAST}${CAST.replace('n =', 'm =')}` });
      assert.equal(more.code, RED, more.out);
      const beside = await r.pr({ 'src/old.test.ts': CAST, 'src/never.test.ts': CAST });
      assert.equal(beside.code, RED, beside.out);
      assert.match(beside.out, /src\/never\.test\.ts/u);
    } finally {
      await r.done();
    }
  });

  // Catches: a push held up by a linter that hangs or is missing, and a finding let through as if it were one.
  test('--within: a finding is red, and a verdict that is not there in time, or cannot be had, is none', skip, async () => {
    const r = repo(ENFORCING);
    const within = async (seconds) => {
      const started = Date.now();
      const { code, out } = await start(process.execPath, [SCRIPT, '--within', String(seconds)], r.dir, ENV);
      return { code, out, ms: Date.now() - started };
    };
    try {
      const green = await r.pr({ 'src/b.ts': 'export const b = 1;\n' });
      assert.equal(green.code, 0, green.out);
      const still = await within(60);
      assert.equal(still.code, 0, still.out);
      assert.doesNotMatch(still.out, /✖/u);
      await r.pr({ 'src/c.ts': CAST });
      const red = await within(60);
      assert.equal(red.code, RED, red.out);
      assert.match(red.out, /garden\/no-double-cast.*src\/c\.ts/u);
      rmSync(join(r.dir, 'node_modules'));
      const missing = await within(60);
      assert.equal(missing.code, NO_VERDICT, missing.out);
      r.write({ 'node_modules/.bin/oxlint': '#!/bin/sh\nexec sleep 5\n' });
      chmodSync(join(r.dir, 'node_modules', '.bin', 'oxlint'), 0o755);
      const late = await within(1);
      assert.equal(late.code, NO_VERDICT, late.out);
      assert.match(late.out, /no verdict after 1 s/u);
      assert.ok(late.ms < 4_500, `${late.ms} ms`);
    } finally {
      await r.done();
    }
  });

  // Catches: a light clone that sends its change to CI unread, CI judging with a linter from the network, a half one that stays, and
  // the version somebody else chose.
  test('without packages the pinned linter comes alone, once, whole, and never in CI', async () => {
    const r = repo(ENFORCING);
    const asked = [];
    const bring = (whole) => (dir, what) => {
      asked.push(what);
      mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true });
      writeFileSync(join(dir, 'node_modules', '.bin', 'oxlint'), '');
      return whole;
    };
    const here = (env, whole) => oxlintHere({ root: r.dir, env, bring: bring(whole) });
    const pinned = (oxlint) => r.write({ 'package.json': { devDependencies: { oxlint } } });
    const place = join(r.dir, '.git', 'intafaced-oxlint', '1.2.3', 'node_modules', '.bin', 'oxlint');
    try {
      rmSync(join(r.dir, 'node_modules'), { recursive: true, force: true });
      pinned('^1.2.3');
      assert.equal(here({}, true), null, 'a range is no pinned version');
      pinned('1.2.3');
      assert.equal(here({ CI: 'true' }, true), null);
      assert.deepEqual(asked, []);
      assert.equal(here({}, false), null, 'one that broke off halfway');
      assert.equal(here({}, true), place);
      assert.equal(here({}, true), place);
      assert.deepEqual(asked, ['oxlint@1.2.3', 'oxlint@1.2.3'], 'the second whole one was there already');
      assert.deepEqual(readdirSync(join(r.dir, '.git', 'intafaced-oxlint')), ['1.2.3']);
      r.write({ 'node_modules/.bin/oxlint': 'its own' });
      assert.equal(here({}, true), join(r.dir, 'node_modules', '.bin', 'oxlint'), "the checkout's own goes first");
    } finally {
      await r.done();
    }
  });

  test('changedFiles handles filenames containing quotes without git C-quoting corruption', async () => {
    const r = repo(ENFORCING);
    try {
      r.write({ 'src/a"b.ts': 'export const ok = 1;\n' });
      r.git('add', '-A');
      r.git('commit', '-q', '--no-verify', '-m', 'quoted path');
      const files = changedFiles('origin/main', 'HEAD', r.dir);
      assert.deepEqual(files, [{ base: null, head: 'src/a"b.ts' }]);
    } finally {
      await r.done();
    }
  });
});
