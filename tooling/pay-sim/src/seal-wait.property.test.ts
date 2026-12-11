import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

// The merge seal's wait (tooling/ci/journey-seal.mjs), class ci-api-budget-and-skips (intafaced#13585). Tooling's only
// vitest package holds it: a fast-check failure is read as the test's own check only under vitest. The seal is plain .mjs.
type Seal = {
  WAIT_POLLS: number;
  WAIT_POLL_MS: number;
  waitInputs(o: {
    get: (path: string) => Promise<unknown>;
    repo: string;
    sha: string;
    number: string;
    sleep: (ms: number) => Promise<void>;
    log: (line: string) => void;
    now: () => number;
  }): Promise<void>;
};
const SEAL = new URL('../../ci/journey-seal.mjs', import.meta.url).href;
const { WAIT_POLLS, WAIT_POLL_MS, waitInputs }: Seal = await import(SEAL);

const REPO = 'INTAFACED/intafaced';
const SHA = 'a'.repeat(40);
const MIN = 60_000;
const BOUND = WAIT_POLLS * WAIT_POLL_MS;

// One poll: how long its reads take (a quick answer, or a spent API budget waited out to its reset, up to an hour), and
// whether GitHub answers it with the change's inputs still going or not at all (a 5xx).
const poll = fc.record({
  readMs: fc.oneof(fc.integer({ min: 0, max: MIN }), fc.integer({ min: MIN, max: 60 * MIN })),
  unanswered: fc.oneof(fc.constant(null), fc.constantFrom(502, 503, 504)),
});

describe("the seal's wait for its inputs", () => {
  // Catches: a change to the seal's wait that bounds it by poll count alone again, so slow or budget-spent GitHub
  // reads stretch it past its hour and the required check stays pending; the example cases fix each read's duration
  // and miss the mixes of slow reads and 5xx answers a property generates.
  it('starts no further wait once its hour has passed, however long GitHub takes to answer, and then fails closed', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(poll, { minLength: WAIT_POLLS, maxLength: WAIT_POLLS }), async (polls) => {
        let clock = 0;
        let read = 0;
        const sleptAt: number[] = [];
        const get = async (path: string) => {
          if (!path.endsWith('/pulls/7')) return { workflow_runs: [] };
          const p = polls[read++ % polls.length]!;
          clock += p.readMs;
          if (p.unanswered) throw Object.assign(new Error(`${path}: HTTP ${p.unanswered}`), { status: p.unanswered });
          return { number: 7, state: 'open', draft: false, head: { sha: SHA } };
        };
        const advance = async (ms: number) => {
          sleptAt.push(clock);
          clock += ms;
        };
        const ended = await waitInputs({ get, repo: REPO, sha: SHA, number: '7', sleep: advance, log: () => {}, now: () => clock }).then(
          () => 'judged',
          (e: Error) => e.message,
        );
        expect(ended).toMatch(/the seal fails closed/);
        expect(read).toBeLessThanOrEqual(WAIT_POLLS);
        expect(sleptAt.filter((t) => t >= BOUND)).toEqual([]);
      }),
      { includeErrorInReport: true },
    );
  });
});
