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
 * What it rewrites, in every tracked file but the journey tests and the recorded CI fixtures (both record the past):
 *   - a relative path in a string (an import, `vi.mock`, `import()`, `resolve(here, '../..')`, a CSS `@import`), in a
 *     file that moved or naming a file that moved, read from where the file stood and written from where it stands now;
 *   - a repository path that names a moved folder (`apps/customer/src/features/money/screen/…`, `src/features/money/screen/…`), in code,
 *     config, docs and the CI baselines keyed by path.
 * Then it runs tooling/shape/feature-entry.mjs, which sends each import that now reaches inside another feature to that
 * feature's entry. A second run finds nothing to move and nothing to rewrite.
 *
 * WAITING (tooling/shape/waiting-screens.json): the screens that stay in `src/screens/` for now, each with what it waits for. The trading desk's wait for
 * the desk's own rebuild, which moves them. Home, Coin and Pay import from several other features: inside a feature
 * each of those imports goes through the other feature's entry, and today's entries carry their whole feature (Home's
 * page would load the Money and Trade copy catalogs, src/data/core-imports.test.ts; Pay and Coin would load a fifth
 * more script). They move once the entries they read are light.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCREENS = 'apps/customer/src/screens';
const FEATURES = 'apps/customer/src/features';
/** The screens that stay in `src/screens/` for now, each with what it waits for (one list: the app's folder test reads it too). */
export const WAITING = JSON.parse(readFileSync(join(ROOT, 'tooling/shape/waiting-screens.json'), 'utf8'));
const CODE = /\.(?:[cm]?[jt]sx?|css|html)$/u;
const TEXT = /\.(?:[cm]?[jt]sx?|css|html|json|md|ya?ml|sh)$/u;
const EXT = ['.ts', '.tsx', '.mts', '.js', '.jsx', '.mjs', '.cjs', '.css', '.json'];
// Files that record the past: a changed journey test voids its proof, a CI fixture is a recorded diff, and the reach map is
// built from main's own runs (journey-reach-map.mjs checks it against them).
const KEEP = [
  /^apps\/customer\/tests\/real-app\/J-[^/]+\.pw\.mjs$/u,
  /^tooling\/ci\/fixtures\//u,
  /^tooling\/ci\/journey-reach-map\.json$/u,
];

/** The moves: [from, to] folder pairs, one per screen folder outside the desk. */
export function movesOf(files) {
  const ids = [...new Set(files.map((f) => f.startsWith(`${SCREENS}/`) && f.slice(SCREENS.length + 1).split('/')))]
    .filter((p) => p && p.length > 1)
    .map((p) => p[0]);
  return [...new Set(ids)]
    .filter((id) => !Object.hasOwn(WAITING, id))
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
  return text.replace(/(['"`])(\.{1,2}\/[^'"`\n$?#]*)([?#][^'"`\n]*)?\1/gu, (whole, q, spec, query = '') => {
    const target = posix.normalize(posix.join(posix.dirname(file), spec)).replace(/\/$/u, '');
    if (!known(target)) return whole;
    const there = moved(moves, target);
    if (there === target && now === file) return whole;
    let rel = posix.relative(posix.dirname(now), there) || '.';
    if (!rel.startsWith('.')) rel = `./${rel}`;
    if (spec.endsWith('/') && !rel.endsWith('/')) rel += '/';
    return `${q}${rel}${query}${q}`;
  });
}

/** Rewrites the repository paths that name a moved folder (`apps/customer/src/screens/<id>` or `src/screens/<id>`). */
export function rewriteRepoPaths(text, moves) {
  let out = text;
  for (const [from, to] of moves) {
    const tail = from.slice('apps/customer/'.length);
    out = out.replace(
      new RegExp(`(^|[^\\w/-])((?:apps/customer/)?)${tail.replace(/[/.]/gu, '\\$&')}(?![\\w-])`, 'gu'),
      (_, pre, app) => `${pre}${app}${to.slice('apps/customer/'.length)}`,
    );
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
