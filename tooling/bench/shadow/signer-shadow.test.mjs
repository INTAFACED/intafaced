// The signer shadow's own parts (#14465): its quantiles, its comparison, and the corpus's seeded draws and high-s twin.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { highSTwin, seeded } from './signer-corpus.mjs';
import { differences, quantile } from './signer-shadow.mjs';

test('quantile is nearest rank', () => {
  assert.equal(quantile([], 0.5), null);
  assert.equal(quantile([5, 1, 3], 0.5), 3);
  assert.equal(
    quantile(
      Array.from({ length: 100 }, (_, i) => i + 1),
      0.99,
    ),
    99,
  );
});

test('differences names each field that differs, and a request the Rust did not answer', () => {
  const ts = [
    { id: 1, verdict: 'accept', digest: '0xaa', recovered: '0x01' },
    { id: 2, verdict: 'signature_mismatch', digest: null, recovered: null },
    { id: 3, verdict: 'accept', digest: '0xbb', recovered: '0x02' },
  ];
  const rust = [
    { id: 1, verdict: 'accept', digest: '0xaa', recovered: '0x01' },
    { id: 2, verdict: 'accept', digest: '0xcc', recovered: null },
  ];
  assert.deepEqual(differences(ts, rust), [
    { id: 2, field: 'verdict', ts: 'signature_mismatch', rust: 'accept' },
    { id: 2, field: 'digest', ts: null, rust: '0xcc' },
    { id: 3, field: 'missing', ts: 'answered', rust: null },
  ]);
  assert.deepEqual(differences(ts.slice(0, 1), rust), []);
});

test('the corpus draws the same numbers from the same seed', () => {
  const a = seeded(7);
  const b = seeded(7);
  const drawn = Array.from({ length: 5 }, () => a());
  assert.deepEqual(
    drawn,
    Array.from({ length: 5 }, () => b()),
  );
  assert.ok(drawn.every((n) => n >= 0 && n < 1));
});

test("the high-s twin is n - s with v's parity flipped, and twice is the original", () => {
  const sig = `0x${'11'.repeat(32)}${'22'.repeat(32)}1b`;
  const twin = highSTwin(sig);
  const n = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  assert.equal(twin.slice(0, 66), sig.slice(0, 66));
  assert.equal(BigInt(`0x${twin.slice(66, 130)}`), n - BigInt(`0x${'22'.repeat(32)}`));
  assert.equal(twin.slice(130), '1c');
  assert.equal(highSTwin(twin), sig);
});
