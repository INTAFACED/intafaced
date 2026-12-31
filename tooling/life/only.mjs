// This run stops the bank and starts it again beside two pretend firms, so it may touch only a machine that is thrown away afterwards, and only the bank
// that machine started itself. Anywhere else (the beta, somebody's own computer) it stops before its first step.
import path from 'node:path';

export function onlyHere(env) {
  if (env.GITHUB_ACTIONS !== 'true' || env.RUNNER_ENVIRONMENT !== 'github-hosted')
    throw new Error('this runs only on a GitHub test machine: it restarts the bank, and that machine is thrown away');
}
/** `cwd` is where the bank we found was started, `repo` the checkout of this run. */
export function onlyOurs(env, { cwd, repo }) {
  onlyHere(env);
  const from = path.relative(repo, cwd);
  if (from.startsWith('..') || path.isAbsolute(from)) throw new Error('this bank was started by somebody else, so it stays as it is');
}
