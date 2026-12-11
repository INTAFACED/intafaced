import assert from 'node:assert/strict';
import { test } from 'node:test';
import fc from 'fast-check';
import { postgresProcessMatches } from './local-test-state.mjs';

// The stack's own Postgres is checked against postmaster.pid's start time (whole seconds) and ps's lstart. On WSL ps
// reads that start 1 to 2 s off, so a time allowance alone refuses the stack's own database at random. The kernel's
// birth mark (/proc/<pid>/stat field 22) moves with neither clock: when the stack holds the mark for this PID, the
// skew must not matter, and a different mark (a reused PID) must be refused however close the clocks read.
const pgdata = fc
  .array(fc.stringMatching(/^[a-z0-9._-]{1,12}$/), { minLength: 1, maxLength: 4 })
  .map((parts) => `/home/${parts.join('/')}/data/postgres`);
const ticks = fc.bigInt({ min: 1n, max: 10n ** 12n }).map(String);

// Catches: a Postgres check that ignores the birth mark the stack recorded and falls back to the 2-second clock allowance,
// so WSL's 1 to 2 s ps skew refuses the stack's own database as "replaced", or one that trusts any mark so a reused PID
// passes. Types and lint can't see a clock skew, and the example cases pin a single skew; this draws any skew up to 5 s
// either way, any data directory and any mark, and checks the own process passes and a reused one is refused.
test("the stack's own Postgres is held to its birth mark, never to the clocks' skew", () => {
  fc.assert(
    fc.property(
      pgdata,
      fc.integer({ min: 1_600_000_000, max: 2_000_000_000 }),
      fc.integer({ min: -5000, max: 5000 }),
      ticks,
      ticks,
      (dir, startedSec, skewMs, mark, other) => {
        const startedAt = startedSec * 1000;
        const command = `/usr/lib/postgresql/16/bin/postgres -D ${dir} -p 15432`;
        const own = { command, startedAt: startedAt + skewMs, kernelStart: mark };
        assert.equal(postgresProcessMatches(dir, startedAt, own, mark), true, `own Postgres refused at a ${skewMs} ms skew`);
        if (other !== mark) {
          const reused = { command, startedAt, kernelStart: other };
          assert.equal(postgresProcessMatches(dir, startedAt, reused, mark), false, 'a reused PID passed on its start time');
        }
        const sibling = { command: `/usr/lib/postgresql/16/bin/postgres -D ${dir}-x -p 15432`, startedAt, kernelStart: mark };
        assert.equal(postgresProcessMatches(dir, startedAt, sibling, mark), false, 'another data directory passed');
      },
    ),
    { numRuns: 200 },
  );
});
