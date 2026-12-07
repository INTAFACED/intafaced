/**
 * setup-node's pnpm cache only where pnpm installs (#13824, #13603). `actions/setup-node` with `cache: pnpm` saves the
 * pnpm store in its post step, and that post step fails the job when the store was never made: "Path Validation Error:
 * Path(s) specified in the action for caching do(es) not exist". A job whose `pnpm install` is skipped on some runs (a
 * Real-app journeys run with nothing to run, a Bug test run that finds no bug) went red on exactly those runs.
 *
 * The rule, for every job in .github/workflows: a setup-node step that turns a cache on runs it only when an install
 * runs too. It holds when the job has an unconditional `pnpm install`, or the setup-node's own `if:` or its `cache:`
 * expression carries the condition of one of the job's `pnpm install` steps. A job whose install happens inside a
 * script is named in INSTALLS_ELSEWHERE with that script.
 *
 * Planted faults at the bottom prove the rule fails on the shapes the two issues hit. Run by tooling/scripts/tooling-tests.mjs.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadYaml } from './workflow-writes.mjs';

const YAML = await loadYaml();
const WORKFLOWS = join(process.cwd(), '.github', 'workflows');

/** `<file> <job>` -> why its skipped `pnpm install` step is not the only install. */
const INSTALLS_ELSEWHERE = {
  // The `before` side installs inside look-base.mjs (buildAt runs `pnpm install --frozen-lockfile`).
  'look-pr.yml build': 'tooling/ci/look-base.mjs',
};

const isSetupNode = (step) => String(step?.uses ?? '').startsWith('actions/setup-node@');
const installs = (step) => /\bpnpm install\b/.test(String(step?.run ?? ''));
const bare = (cond) =>
  String(cond ?? '')
    .replace(/^\$\{\{\s*|\s*\}\}$/g, '')
    .trim();

/** The problems in one workflow's text: one line per setup-node whose cache can be on while no install runs. */
export function cacheProblems(file, text) {
  const wf = YAML.parse(text);
  const problems = [];
  for (const [id, job] of Object.entries(wf?.jobs ?? {})) {
    const steps = job?.steps ?? [];
    const installSteps = steps.filter(installs);
    if (installSteps.some((s) => s.if === undefined)) continue;
    if (INSTALLS_ELSEWHERE[`${file} ${id}`]) continue;
    const conds = installSteps.map((s) => bare(s.if)).filter(Boolean);
    for (const step of steps.filter(isSetupNode)) {
      const cache = String(step.with?.cache ?? '');
      if (cache === '') continue;
      const gate = `${bare(step.if)} ${cache}`;
      if (conds.some((c) => gate.includes(c))) continue;
      problems.push(
        `${file} job ${id}: setup-node caches pnpm (cache: ${cache}${step.if ? `, if: ${step.if}` : ''}) on runs where ` +
          `no pnpm install runs (${conds.length ? conds.join(' | ') : 'none in the job'}); its post step then fails. ` +
          `Give its cache the install's condition, or move the cache to a setup-node gated like the install.`,
      );
    }
  }
  return problems;
}

test("no workflow job turns on setup-node's pnpm cache on a run that installs nothing", () => {
  const problems = readdirSync(WORKFLOWS)
    .filter((f) => /\.ya?ml$/.test(f))
    .flatMap((f) => cacheProblems(f, readFileSync(join(WORKFLOWS, f), 'utf8')));
  assert.deepEqual(problems, []);
});

test('each INSTALLS_ELSEWHERE script still installs', () => {
  for (const script of Object.values(INSTALLS_ELSEWHERE)) {
    assert.match(readFileSync(script, 'utf8'), /'pnpm', \['install'/, `${script} no longer runs pnpm install`);
  }
});

const job = (setupNode, install) =>
  YAML.stringify({
    jobs: {
      j: {
        steps: [
          { uses: 'actions/setup-node@x', ...setupNode },
          { run: 'pnpm install --frozen-lockfile', ...install },
        ],
      },
    },
  });

test('planted: the scoreboard shape of #13824 fails', () => {
  assert.equal(cacheProblems('w.yml', job({ with: { cache: 'pnpm' } }, { if: "env.NOTHING != 'true'" })).length, 1);
});

test('planted: the Bug test shape of #13603 fails', () => {
  assert.equal(cacheProblems('w.yml', job({ with: { cache: 'pnpm' } }, { if: "steps.bug.outputs.issue != ''" })).length, 1);
});

test('planted: a cache gated on the install, an unconditional install, or no cache passes', () => {
  assert.deepEqual(
    cacheProblems('w.yml', job({ with: { cache: "${{ env.NOTHING != 'true' && 'pnpm' || '' }}" } }, { if: "env.NOTHING != 'true'" })),
    [],
  );
  assert.deepEqual(
    cacheProblems('w.yml', job({ if: "steps.bug.outputs.issue != ''", with: { cache: 'pnpm' } }, { if: "steps.bug.outputs.issue != ''" })),
    [],
  );
  assert.deepEqual(cacheProblems('w.yml', job({ with: { cache: 'pnpm' } }, {})), []);
  assert.deepEqual(cacheProblems('w.yml', job({ with: { 'package-manager-cache': false } }, { if: 'x' })), []);
});
