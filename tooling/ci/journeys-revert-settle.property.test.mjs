import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import fc from 'fast-check';

// GitHub starts no run whose concurrency group passes 400 characters (main-bisect.yml's group holds the steps),
// so the settle start must split a long step list into dispatches that each fit, every step in exactly one of them.
const SCRIPT = fileURLToPath(new URL('./journeys-revert.mjs', import.meta.url));
const HEAD = 'a'.repeat(40);
const GROUP_MAX = 400;
// main-bisect.yml: format('main-bisect-journeys{0}-{1}-{2}-{3}', '-settle', inputs.base, inputs.bad, inputs.journeys)
const group = (i) => `main-bisect-journeys${i.confirm === 'settle' ? '-settle' : ''}-${i.base}-${i.bad}-${i.journeys}`;

// A fetch that answers GitHub as a settle needs: main's head, no earlier runs, and every dispatch started (204).
const STUB = `
import { appendFileSync } from 'node:fs';
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.endsWith('/actions/workflows/main-bisect.yml/dispatches')) {
    appendFileSync(process.env.DISPATCH_LOG, init.body + '\\n');
    return new Response(null, { status: 204 });
  }
  if (u.includes('/commits/main')) return Response.json({ sha: '${HEAD}' });
  if (u.includes('/actions/workflows/main-bisect.yml/runs')) return Response.json({ workflow_runs: [] });
  return Response.json({});
};
`;

const journey = fc.tuple(
  fc.constantFrom('portfolio', 'cex-spot', 'wallet', 'onboarding-kyc', 'p2p-escrow-dispute', 'treasury-sweep'),
  fc.integer({ min: 1, max: 40 }),
);
const step = fc.tuple(journey, fc.integer({ min: 1, max: 30 })).map(([[name, n], k]) => `J-${name}-${n}#${k}`);

// Catches: a settle that sends every broken step in one main-bisect dispatch, so a long step list makes a concurrency group
// over GitHub's 400 characters and no run starts, or a split that drops or repeats a step. Types and lint can't see a string's length at run time, and the examples hold a few fixed lists;
// this draws any mix of journeys and step numbers, 30 to 60 steps, and checks every dispatch's group and every step once.
// 30 steps never fit one group, so every run needs a split; each run starts the script in its own node, so runs are few.
test("a settle's dispatches each fit GitHub's 400-character group, and each broken step is in exactly one", () => {
  const dir = mkdtempSync(join(tmpdir(), 'settle-split-'));
  let run = 0;
  try {
    fc.assert(
      fc.property(fc.uniqueArray(step, { minLength: 30, maxLength: 60, size: 'max' }), (steps) => {
        const log = join(dir, `${(run += 1)}.jsonl`);
        const env = {
          ...process.env,
          GITHUB_REPOSITORY: 'o/r',
          GH_TOKEN: 'x',
          STEPS: steps.join(','),
          RED_RUN: '1',
          REASON: 'r',
          DISPATCH_LOG: log,
        };
        for (const k of ['GITHUB_STEP_SUMMARY', 'GITHUB_OUTPUT', 'DRY_RUN', 'NODE_TEST_CONTEXT']) delete env[k];
        const r = spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(STUB)}`, SCRIPT, 'settle'], {
          env,
          encoding: 'utf8',
        });
        assert.equal(r.status, 0, r.stdout + r.stderr);
        const dispatches = readFileSync(log, 'utf8')
          .trim()
          .split('\n')
          .map((l) => JSON.parse(l).inputs);
        for (const d of dispatches) assert.ok(group(d).length <= GROUP_MAX, `a group of ${group(d).length} characters: ${group(d)}`);
        const sent = dispatches.flatMap((d) => d.journeys.split(','));
        assert.deepEqual([...sent].sort(), [...steps].sort());
      }),
      { numRuns: 3, endOnFailure: true },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
