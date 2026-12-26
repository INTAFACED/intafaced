#!/usr/bin/env node
// `pnpm test`, `pnpm typecheck` and `pnpm lint`. For a person and on GitHub they are what they always were. An agent that names nothing
// gets only what its branch changed (tooling/check.mjs): GitHub runs the rest before a merge anyway, on free machines (project-state#5393).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isEntry } from './is-entry.mjs';
import { agentStart, pushThen } from './stack-rule.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const WHOLE = { test: ['turbo', 'run', 'test'], typecheck: ['turbo', 'run', 'typecheck'], lint: ['oxlint', '-c', '.oxlintrc.json'] };
const ONE_PACKAGE = /^(?:(?:@[\w.-]+\/)?[\w-][\w.-]*|(?:\.\/)?(?:apps|packages|services)\/[\w-][\w.-]*)$/;

/** Whether these arguments name packages one by one (test, typecheck) or files and folders (lint), so that it isn't the whole repository. */
export function namesItsPart(what, args, root = ROOT) {
  if (what === 'lint') return args.some((a) => !a.startsWith('-') && resolve(root, a) !== resolve(root) && existsSync(resolve(root, a)));
  const end = args.indexOf('--');
  const own = end < 0 ? args : args.slice(0, end);
  const filters = own.flatMap((a, i) => /^(?:--filter|-F)=(.*)$/.exec(a)?.[1] ?? (/^(?:--filter|-F)$/.test(a) ? (own[i + 1] ?? '') : []));
  return filters.length > 0 && filters.every((f) => ONE_PACKAGE.test(f));
}

/** GitHub's own runs say GITHUB_ACTIONS. `CI=true` alone doesn't count: agents set it to keep a command from asking questions. */
export const onlyChanged = ({ what, args, env, root = ROOT }) =>
  agentStart(env) && env.GITHUB_ACTIONS !== 'true' && !namesItsPart(what, args, root);

/** What an agent reads first: that this is less than it asked for, and how it gets the rest from GitHub. */
export const say = (what, branch) =>
  [
    `pnpm ${what}: only what this branch changed. GitHub runs the rest, with what depends on it, in about 3 minutes.`,
    '  An open pull request, also a draft, does that by itself at every push. Without one, commit and:',
    `    ${pushThen(branch, (name) => `gh workflow run ci.yml --ref ${name}`)}`,
    what === 'lint'
      ? '  Named files here: pnpm lint <path>'
      : `  One package here: pnpm ${what} --filter=@intafaced/<name>${what === 'test' ? '. One file: node_modules/.bin/vitest run <file>, in its package' : ''}`,
    '',
  ].join('\n');

function main([what, ...args]) {
  if (!Object.hasOwn(WHOLE, what)) throw new Error(`whole-repo.mjs takes one of ${Object.keys(WHOLE).join(', ')}`);
  const narrow = onlyChanged({ what, args, env: process.env });
  if (narrow) {
    const branch = spawnSync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout?.trim();
    console.log(say(what, branch));
  }
  const [bin, ...fixed] = WHOLE[what];
  const { status, error } = narrow
    ? spawnSync(process.execPath, [join(ROOT, 'tooling/check.mjs'), '--only', what], { cwd: ROOT, stdio: 'inherit' })
    : spawnSync(join(ROOT, 'node_modules/.bin', bin), [...fixed, ...args], { cwd: ROOT, stdio: 'inherit' });
  if (error) console.error(String(error.message));
  process.exitCode = status ?? 1;
}

if (isEntry(import.meta.url)) main(process.argv.slice(2));
