// SHARED MODULES — a package's plain test files run in workers that keep their loaded modules from one file to the next
// (vitest `isolate: false`); every other file runs as before, each in a fresh module graph.
//
// Module loading is most of what the unit tests cost: on main run 48224360376 the Customer pieces spent 160 to 212 s
// importing against 46 to 64 s running tests, svc-trade's 93 to 145 s against 120 to 180 (project-state#4594). A test
// file that imports the app's feature barrels loads 2 to 9 s of modules, and an isolated run loads them again for every
// file. Measured on the box (3 workers, 9 Dec 2026), the files this keeps shared: Customer's 232 took 190 s isolated and
// 27 s shared, svc-trade's 160 235 s and 46 s, svc-pay's 69 77 s and 16 s, with the same results.
//
// Shared is safe only for a file that leaves nothing behind and reads nothing another file leaves. A file is shared when
// its own text touches none of what a test leaves behind (RISKY: vitest's mocks, spies, timers and stubs, the DOM and
// storage, the process's environment, hooks around the whole file, a database), and no other test file imports it (a
// test file loaded once as another's module registers its cases there, and its own run then finds none: Customer's
// data/money-paths.test.ts). Its source is read when the config loads, so a file that starts to mock moves back by
// itself. A file that reads state other files leave in shared modules (a registry their imports fill, a module's
// counter) passes alone and fails shared: it says `shared-modules: isolated` in a comment, with the reason.
//
// INTAFACED_SHARED_MODULES=0 runs every file isolated, as before, to tell a leak from a real failure.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configDefaults } from 'vitest/config';

/** What a test file may leave behind or read from another file: any of it keeps the file isolated. */
const RISKY = new RegExp(
  [
    String.raw`\bvi\.`, // mocks, spies, fake timers, stubbed globals and env, module resets
    String.raw`vitest-environment`, // a per-file environment
    String.raw`\b(?:document|window|navigator|localStorage|sessionStorage|globalThis|customElements)\b`,
    String.raw`@testing-library|\brender\(`,
    String.raw`\bprocess\.(?:env|on|once|exit|chdir|argv|stdout|stderr)\b`,
    String.raw`\b(?:beforeAll|afterAll)\b`, // a whole file's setup: servers, schemas, pools
    String.raw`\bpg\b|sql|SQL|DATABASE|[Ss]chema\b|withDb|testDb|postgres|redis|nats`,
    String.raw`\bnew\s+Worker\b|child_process|node:worker_threads`,
    String.raw`shared-modules: isolated`, // the file's own word: it reads state other files leave
  ].join('|'),
);

// Any file vitest's default include could take. Only what vitest's default exclude skips is skipped, so every file a
// package's include takes is seen here and lands in exactly one of the two projects.
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const SKIP_DIR = new Set(['node_modules', '.git']);

/** Every test file under `root`, relative to it, sorted. */
function testFiles(root) {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) {
        if (!SKIP_DIR.has(e.name)) walk(join(dir, e.name));
      } else if (TEST_FILE.test(e.name)) out.push(relative(root, join(dir, e.name)).split('\\').join('/'));
    }
  };
  walk(root);
  return out.sort();
}

// A relative import of a test file: `from './x.test'`, `import('../y.test.ts')`.
const TEST_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*)['"](\.{1,2}\/[^'"]*\.(?:test|spec)(?:\.[cm]?[jt]sx?)?)['"]/g;
const NO_EXT = /\.[cm]?[jt]sx?$/;

/** The test files that may share their workers' modules: every test file under `root` whose text is free of RISKY and
 *  that no other test file imports. */
function sharedFiles(root, read = (f) => readFileSync(join(root, f), 'utf8')) {
  const files = testFiles(root);
  const text = new Map(files.map((f) => [f, read(f)]));
  const imported = new Set();
  for (const [f, t] of text) {
    for (const [, spec] of t.matchAll(TEST_IMPORT)) imported.add(join(dirname(f), spec).split('\\').join('/').replace(NO_EXT, ''));
  }
  return files.filter((f) => !imported.has(f.replace(NO_EXT, '')) && !RISKY.test(text.get(f)));
}

/** The files `shareModules` shares for the config at `configUrl`, paths from its folder: none when it shares none. */
export function sharedTestFiles(configUrl, { env = process.env } = {}) {
  if (env.INTAFACED_SHARED_MODULES === '0') return [];
  return sharedFiles(fileURLToPath(new URL('.', configUrl)));
}

/**
 * The `test` settings that split a package's run in two projects: `shared` (its plain files, isolate off) and
 * `isolated` (everything else, as before). Spread into the config's `test`, after TEST_BUDGET. Both projects extend the
 * package's own config, so plugins, env, setup files and the pool stay its own. Off (no projects) when
 * INTAFACED_SHARED_MODULES=0 or when no file qualifies.
 */
export function shareModules(configUrl, { env = process.env } = {}) {
  if (env.INTAFACED_SHARED_MODULES === '0') return {};
  const root = fileURLToPath(new URL('.', configUrl));
  const all = testFiles(root);
  const files = sharedFiles(root);
  if (!files.length) return {};
  const shared = new Set(files);
  // Each project narrows the package's own include by excluding the other's files. Not by `include`: a project that
  // extends the config adds its include to the package's own (vite's mergeConfig joins lists), so a shared project
  // given its files as `include` would take every file the package includes.
  return {
    projects: [
      {
        extends: true,
        test: { name: 'shared', isolate: false, exclude: [...configDefaults.exclude, ...all.filter((f) => !shared.has(f))] },
      },
      { extends: true, test: { name: 'isolated', exclude: [...configDefaults.exclude, ...files] } },
    ],
  };
}
