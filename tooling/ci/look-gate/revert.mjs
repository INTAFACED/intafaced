import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const beside = new URL('./exact-revert.mjs', import.meta.url);
const { autoRevertOf } = await import(
  existsSync(fileURLToPath(beside)) ? beside.href : new URL('../exact-revert.mjs', import.meta.url).href
);

export const BUILT_FROM = 'look-built-from.txt';

export function revertParent({ env, base, read, dir }) {
  const culprit = autoRevertOf(env, base, read);
  if (!culprit) return { why: "not main-bisect's proven revert: judged as any pull request" };
  let parent;
  try {
    parent = read(['rev-parse', `${culprit}^`]).trim();
  } catch {
    return { why: `the culprit ${culprit.slice(0, 10)} has no parent to read` };
  }
  const file = join(dir ?? '', BUILT_FROM);
  const built = dir && existsSync(file) ? readFileSync(file, 'utf8').trim() : null;
  if (built !== parent)
    return {
      why: `the parent build is ${built ?? 'missing'}, not ${parent.slice(0, 10)} (${culprit.slice(0, 10)}^): judged as any pull request`,
    };
  return { culprit, parent };
}
