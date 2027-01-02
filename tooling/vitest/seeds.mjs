import { spawnSync } from 'node:child_process';

const git = (root, ...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8' });

/**
 * Whether one of these folders or files, named from the root of the repository, is another one than on main. In CI the commit before this one is main's. Null: git can't say.
 */
export function changedSinceMain(paths, { root = process.cwd(), ci = Boolean(process.env.CI) } = {}) {
  const base = ci ? 'HEAD^1' : git(root, 'merge-base', 'origin/main', 'HEAD').stdout?.trim();
  if (!base) return null;
  const { status } = git(root, 'diff', '--quiet', base, '--', ...paths.map((p) => `:/${p}`));
  return status === 0 ? false : status === 1 ? true : null;
}

/**
 * Which random stories a test plays. Where the code that they are about changed, `count` that nobody has seen before. Everywhere else the same `count` as
 * ever, so that nobody's change turns red by a chance that has nothing to do with it. Every seed that once failed is among them in both cases. New ones for
 * main itself come each night: .github/workflows/random-stories-nightly.yml. `from`: only these, to repeat one or to play many.
 */
export function storySeeds({ count, failed, about, from }, changed = changedSinceMain) {
  const next = (start) => Array.from({ length: count }, (_, i) => start + i);
  if (!Number.isSafeInteger(count) || count < 1) throw new Error('Story count must be a positive integer. Check RUNS or ROUNDS.');
  if (from !== undefined && from !== '') {
    const start = Number(from);
    if (!/^[+-]?\d+$/.test(String(from).trim()) || !Number.isSafeInteger(start) || !Number.isSafeInteger(start + (count - 1)))
      throw new Error('SEED must start a range of safe integers. For 100 through 107 use SEED=100 RUNS=8 (ROUNDS=8 for the app).');
    return next(start);
  }
  // Where nobody can say, they are new ones: that is never less than before.
  const start = changed(about) === false ? 1 : 1_000_000 + Math.floor(Math.random() * 1e9);
  return [...new Set([...failed, ...next(start)])];
}
