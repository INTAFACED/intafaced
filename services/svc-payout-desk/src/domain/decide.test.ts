import { describe, expect, it } from 'vitest';
import { decide, type Clock, type Decided, type Facts } from './decide.js';

/**
 * Every combination of facts and clocks that can differ in effect, a few hundred thousand of them. The blocks and times are small
 * numbers: what matters is only which comes before which.
 */
const VERSION = 2;
const landings: Array<Facts['landing']> = [
  null,
  ...[1n, 3n, 6n].flatMap((block) =>
    [VERSION, 1, null].flatMap((version) => [
      { version, block, vouched: null, disputed: false, told: false },
      { version, block, vouched: null, disputed: true, told: false },
      { version, block, vouched: null, disputed: true, told: true },
      // The block of the contract's word is gone and it could not be asked again yet.
      { version, block, vouched: null, disputed: false, told: true },
      // In the same block at the earliest, or a little later.
      { version, block, vouched: block, disputed: false, told: false },
      { version, block, vouched: block + 2n, disputed: false, told: false },
      { version, block, vouched: block + 2n, disputed: false, told: true },
    ]),
  ),
];
const jobs: Array<Facts['job']> = [
  null,
  ...([null, 'insufficient_balance'] as const).flatMap((refusal) =>
    [false, true].flatMap((out) => [false, true].map((isVoid) => ({ refusal, out, void: isVoid }))),
  ),
];
/** When the newest version ends, and when the last one of all does. */
const ends: Array<[bigint | null, bigint | null]> = [
  [null, null],
  [null, 20n],
  [10n, 10n],
  [10n, 20n],
  [20n, 20n],
];
/** In the order in which a chain goes on. */
const clocks: Clock[] = [
  { now: 5n, counted: 0n, final: 0n },
  { now: 9n, counted: 3n, final: 1n },
  { now: 10n, counted: 5n, final: 3n },
  { now: 25n, counted: 9n, final: 7n },
];
const both = [false, true];

function* everything(): Generator<Facts> {
  for (const withdrawn of both)
    for (const [validBefore, lastEnd] of ends)
      for (const clearUntil of [null, 9n, 10n, 20n])
        for (const missing of [null, 'looking', 'nowhere'] as const)
          for (const landing of landings)
            for (const job of validBefore === null ? [null] : jobs)
              for (const ownReferences of both)
                for (const firstIsFinal of [null, false, true])
                  yield { withdrawn, validBefore, lastEnd, clearUntil, missing, landing, job, ownReferences, firstIsFinal };
}
/** Looks at all of them and says which one is wrong. */
function never(wrong: (p: Facts, clock: Clock, d: Decided, at: number) => boolean): void {
  let seen = 0;
  for (const p of everything())
    for (const [at, clock] of clocks.entries()) {
      seen++;
      const d = decide(p, clock);
      if (wrong(p, clock, d, at)) expect({ facts: p, clock, decided: d }).toBe('impossible');
    }
  expect(seen).toBeGreaterThan(100_000);
}

/** The payment and the contract's word for it both stand in final blocks. */
const isFinal = ({ landing }: Facts, clock: Clock) =>
  landing !== null && landing.vouched !== null && landing.block <= clock.final && landing.vouched <= clock.final;

describe('whatever the facts are', () => {
  it('nothing is sent that is paid, over, withdrawn, not approved by all, or not the only one that may pay it', () => {
    never(
      (p, clock, d) =>
        d.wanted &&
        (p.landing !== null ||
          p.missing !== null ||
          p.withdrawn ||
          p.job === null ||
          p.job.void ||
          p.validBefore === null ||
          clock.now >= p.validBefore ||
          !p.ownReferences ||
          p.firstIsFinal === false ||
          d.final),
    );
  });
  it('the contract has paid it and nobody finds the payment: that is said, whatever else is the matter', () => {
    never((p, _, d) => p.missing !== null && p.landing === null && !d.final && d.waitingFor === null);
  });
  it('what can be sent is sent: nothing waits without a reason that is shown', () => {
    never((_, __, d) => (d.state === 'approved' || d.state === 'sending') && !d.wanted && d.waitingFor === null);
  });
  it('it says paid when the chain shows one of our lists in a block that counts and the contract says so too, and then for as long as that block is there', () => {
    never(
      (p, clock, d) =>
        (d.state === 'paid') !==
        (p.landing?.version != null &&
          !p.landing.disputed &&
          (p.landing.told || (p.landing.vouched !== null && (p.landing.block <= clock.counted || isFinal(p, clock))))),
    );
  });
  it('it says that something ended only after a final block has shown it, for every approval that was ever given', () => {
    never((p, clock, d) => {
      const dead = (end: bigint | null) => end === null || (p.clearUntil !== null && end <= p.clearUntil);
      if (d.state === 'expired') return !dead(p.validBefore) || p.validBefore === null || !dead(p.lastEnd) || p.missing !== null;
      if (d.state === 'closed') return !isFinal(p, clock) && !(p.withdrawn && dead(p.lastEnd));
      return false;
    });
  });
  it('final stays: no later block and no later answer of the contract changes it', () => {
    never((p, _, d, at) => {
      if (!d.final) return false;
      const later = clocks.slice(at).flatMap((clock) => {
        // Once something has landed in a final block, or nothing can land any more, only these can still become known.
        const more = p.landing === null ? [p.clearUntil, 30n] : [p.clearUntil];
        return more.map((clearUntil) => decide({ ...p, clearUntil }, clock));
      });
      return later.some((x) => x.state !== d.state || !x.final);
    });
  });
});
