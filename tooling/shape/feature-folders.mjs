#!/usr/bin/env node
/**
 * FEATURE FOLDERS. Moves each customer screen folder that still sits outside `apps/customer/src/features/` into the
 * feature it belongs to, and rewrites every path that named it, so a feature lives in one folder with one entry
 * (docs/agents/shape.md, rule 2).
 *
 *   node tooling/shape/feature-folders.mjs          move, rewrite, then send every import across features to its entry
 *   node tooling/shape/feature-folders.mjs --dry    print the moves and the rewrites, change nothing
 *
 * `apps/customer/src/screens/<id>/` becomes `apps/customer/src/features/<id>/screen/`: a folder of its own inside the
 * feature, so the screen's `index.tsx` and its files never collide with the feature's entry (`index.ts`) or its own
 * files of the same name (`copy.ts`, `money.css`). The screen registry (src/app/screens.ts) loads it from there.
 *
 * What it rewrites, in every tracked file but the journey tests and the recorded CI fixtures (both record the past) and
 * this script and its test (their examples name folders on purpose):
 *   - a relative path in a string (an import, `vi.mock`, `import()`, `resolve(here, '../..')`, a CSS `@import`), in a
 *     file that moved or naming a file that moved, read from where the file stood and written from where it stands now;
 *   - a path that names a moved folder from the app's `src/` or above (`apps/customer/src/screens/<id>/…`,
 *     `src/screens/<id>/…`, `screens/<id>/…`, a glob `../../screens/<id>/*.ts`), and the same written in a regular
 *     expression (`screens\/<id>\/`), in code, config, docs and the CI baselines keyed by path, so a lint rule, a test's
 *     glob or a check scoped to the old folder keeps reaching the files it reached.
 * Then it runs tooling/shape/feature-entry.mjs, which sends each import that now reaches inside another feature to that
 * feature's entry. A second run finds nothing to move and nothing to rewrite.
 *
 * WAITING (tooling/shape/waiting-screens.json): the screens that stay in `src/screens/` for now, each with what it waits
 * for; empty once every screen has moved. A screen that moves reads other features through their entries; the build
 * treats an entry as free of side effects (apps/customer/vite.config.ts, FEATURE_ENTRY), so that costs the page no script.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = 'apps/customer/src/';
const SCREENS = `${SRC}screens`;
const FEATURES = `${SRC}features`;
/** The screens that stay in `src/screens/` for now, each with what it waits for (one list: the app's folder test reads it too). */
const WAITING = JSON.parse(readFileSync(join(ROOT, 'tooling/shape/waiting-screens.json'), 'utf8'));
const CODE = /\.(?:[cm]?[jt]sx?|css|html)$/u;
const TEXT = /\.(?:[cm]?[jt]sx?|css|html|jsonc?|md|ya?ml|sh)$/u;
const EXT = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '.cjs', '.css', '.json'];
// Files that record the past: a changed journey test voids its proof, a CI fixture is a recorded diff, the reach map is
// built from main's own runs (journey-reach-map.mjs checks it against them), and the 90-day list names a renamed test
// under the name it was caught by (test-catches.mjs, regenerated, never edited). This script and its test name folders as
// examples: rewriting them turned the test's own case into one that proves nothing.
const KEEP = [
  /^apps\/customer\/tests\/real-app\/J-[^/]+\.pw\.mjs$/u,
  /^tooling\/ci\/fixtures\//u,
  /^tooling\/ci\/journey-reach-map\.json$/u,
  /^tooling\/ci\/test-catches\.json$/u,
  /^tooling\/shape\/feature-folders(?:\.test)?\.mjs$/u,
];

/** The moves: [from, to] folder pairs, one per screen folder not waiting. */
export function movesOf(files, waiting = WAITING) {
  const ids = [...new Set(files.map((f) => f.startsWith(`${SCREENS}/`) && f.slice(SCREENS.length + 1).split('/')))]
    .filter((p) => p && p.length > 1)
    .map((p) => p[0]);
  return [...new Set(ids)]
    .filter((id) => !Object.hasOwn(waiting, id))
    .sort()
    .map((id) => [`${SCREENS}/${id}`, `${FEATURES}/${id}/screen`]);
}

/** Where a repository path stands after the moves. */
export function moved(moves, p) {
  for (const [from, to] of moves) if (p === from || p.startsWith(`${from}/`)) return to + p.slice(from.length);
  return p;
}

/** Rewrites the relative paths in one file's text: `file` is where it stood, `files` the tracked files before. */
export function rewriteRelative(text, file, moves, known) {
  const now = moved(moves, file);
  /** The spec read from where the file stood, written from where it stands, or undefined when it names nothing known. */
  const respec = (spec) => {
    const target = posix.normalize(posix.join(posix.dirname(file), spec)).replace(/\/$/u, '');
    if (!known(target)) return undefined;
    const there = moved(moves, target);
    if (there === target && now === file) return undefined;
    let rel = posix.relative(posix.dirname(now), there) || '.';
    if (!rel.startsWith('.')) rel = `./${rel}`;
    if (spec.endsWith('/') && !rel.endsWith('/')) rel += '/';
    return rel;
  };
  return (
    text
      .replace(/(['"`])(\.{1,2}\/[^'"`\n$?#]*)([?#][^'"`\n]*)?\1/gu, (whole, q, spec, query = '') => {
        const rel = respec(spec);
        return rel === undefined ? whole : `${q}${rel}${query}${q}`;
      })
      // A template's folder before its first `${` (`../../packages/ui/src/lit/${sheet}`).
      .replace(/`(\.{1,2}\/[^`\n$?#]*\/)\$\{/gu, (whole, spec) => {
        const rel = respec(spec);
        return rel === undefined ? whole : `\`${rel}\${`;
      })
  );
}

/**
 * Rewrites the paths that name a moved folder from the app's `src/` or above: `apps/customer/src/screens/<id>`,
 * `src/screens/<id>`, `screens/<id>` (a comment, a glob, a list of folders), and each written in a regular expression
 * (`screens\/<id>`), so a rule or a check keyed by the old folder still reaches the files it reached.
 */
export function rewriteRepoPaths(text, moves) {
  let out = text;
  for (const [from, to] of moves) {
    const old = from.slice(SRC.length); // screens/<id>
    const now = to.slice(SRC.length); // features/<id>/screen
    for (const sep of ['/', '\\/']) {
      const at = old
        .split('/')
        .map((p) => p.replace(/[.]/gu, '\\$&'))
        .join(sep.replace(/[\\/]/gu, '\\$&'));
      out = out.replace(new RegExp(`(^|[^\\w-])${at}(?![\\w-])`, 'gu'), (_, pre) => `${pre}${now.split('/').join(sep)}`);
    }
  }
  return out;
}

function main(dry) {
  const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const files = git('ls-files', '-z').split('\0').filter(Boolean);
  const moves = movesOf(files);
  if (moves.length === 0) {
    console.log('feature-folders: nothing to move');
    return 0;
  }
  const set = new Set(files);
  const dirs = new Set(
    files.flatMap((f) =>
      f
        .split('/')
        .slice(0, -1)
        .map((_, i, a) => a.slice(0, i + 1).join('/')),
    ),
  );
  const known = (p) =>
    p === '.' ||
    p === '' ||
    (p.startsWith('..') === false && (set.has(p) || dirs.has(p) || EXT.some((e) => set.has(p + e) || set.has(`${p}/index${e}`))));
  const changed = [];
  for (const f of files) {
    if (!TEXT.test(f) || KEEP.some((k) => k.test(f)) || !existsSync(join(ROOT, f))) continue;
    const text = readFileSync(join(ROOT, f), 'utf8');
    let next = CODE.test(f) ? rewriteRelative(text, f, moves, known) : text;
    next = rewriteRepoPaths(next, moves);
    if (next !== text) changed.push([f, next]);
  }
  for (const [from, to] of moves) console.log(`move ${from}/ -> ${to}/ (${files.filter((f) => f.startsWith(`${from}/`)).length} files)`);
  console.log(`rewrite ${changed.length} files: ${changed.map(([f]) => f).join(', ')}`);
  if (dry) return 0;
  for (const [f, next] of changed) writeFileSync(join(ROOT, f), next);
  for (const [from, to] of moves) {
    mkdirSync(join(ROOT, posix.dirname(to)), { recursive: true });
    git('mv', from, to);
  }
  const entry = spawnSync(process.execPath, [join(ROOT, 'tooling/shape/feature-entry.mjs')], { cwd: ROOT, stdio: 'inherit' });
  return entry.status ?? 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exit(main(process.argv.includes('--dry')));
