import test from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { scoreRead } from './brief-cases.mjs';

const VERDICTS = ['FAITHFUL', 'WEAK', 'MISMATCH'];
const PICTURES = ['SHOWN', 'NOT SHOWN', 'BROKEN', 'NOT READ'];

// A step name as a case writes it and as the reader may echo it back: the same journey and step, spaced either way.
const step = fc
  .record({ journey: fc.constantFrom('J-cex-spot-03', 'J-bank-31', 'J-x-01'), n: fc.integer({ min: 1, max: 30 }) })
  .chain(({ journey, n }) =>
    fc.record({
      asked: fc.constantFrom(`${journey} #${n}`, `${journey}#${n}`),
      read: fc.constantFrom(`${journey} #${n}`, `${journey}#${n}`),
    }),
  );

// Catches: a read scorer that grades a case kept with a picture on the reader's verdict instead of its picture read, so
// a screen drawn as unstyled raw text scores as caught whenever the verdict is WEAK and the picture rule is never
// measured; types and lint pass either branch, and the example cases pin four fixed verdict and picture pairs.
test('a read case kept with a picture scores on the picture alone, every other case on the verdict', () => {
  fc.assert(
    fc.property(
      step,
      fc.constantFrom('bad', 'control'),
      fc.boolean(),
      fc.constantFrom(...VERDICTS),
      fc.constantFrom(...PICTURES),
      ({ asked, read }, kind, withPicture, verdict, picture) => {
        const c = { id: 'p', kind, step: asked, ...(withPicture ? { picture: 'read-pictures/p.png' } : {}) };
        const got = scoreRead(c, { ok: true, lines: [{ step: read, verdict, picture, note: 'n' }] });
        const right = withPicture
          ? kind === 'control'
            ? picture !== 'BROKEN'
            : picture === 'BROKEN'
          : kind === 'control'
            ? verdict === 'FAITHFUL'
            : verdict !== 'FAITHFUL';
        assert.equal(
          got.score,
          right ? 1 : 0,
          `${kind} case${withPicture ? ' with a picture' : ''}: verdict ${verdict}, picture ${picture}`,
        );
      },
    ),
  );
});
