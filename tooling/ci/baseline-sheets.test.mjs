import test from 'node:test';
import assert from 'node:assert/strict';
import { baselineSheets, resizeTo, visualTokens, SHEET_WIDTH, SHEET_SIDE, SHEET_TOKENS, GAP } from './baseline-sheets.mjs';
import { decodePng } from './look-gate/png.mjs';

/** A page whose every row is one grey, `shade(y)`, so a sheet's rows can be traced back to the page's. */
const page = (width, height, shade) => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([shade(y), shade(y), shade(y), 255], (y * width + x) * 4);
  return { width, height, data };
};
const at = (img, x, y) => [...img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4)];

test('the API counts a 28 px square as one visual token', () => {
  assert.equal(visualTokens(28, 28), 1);
  assert.equal(visualTokens(29, 28), 2);
  assert.equal(visualTokens(1440, 900), 52 * 33);
});

test('resizing averages the source area each pixel covers', () => {
  const row = (values) => ({ width: values.length, height: 1, data: Uint8Array.from(values.flatMap((v) => [v, v, v, 255])) });
  assert.deepEqual(at(resizeTo(row([0, 0, 200, 200]), 2, 1), 0, 0), [0, 0, 0, 255]);
  assert.deepEqual(at(resizeTo(row([0, 0, 200, 200]), 2, 1), 1, 0), [200, 200, 200, 255]);
  // Three to two: each output pixel covers one and a half source pixels.
  const two = resizeTo(row([0, 90, 180]), 2, 1);
  assert.deepEqual([at(two, 0, 0)[0], at(two, 1, 0)[0]], [30, 150]);
  // Full size is an exact copy.
  const same = page(5, 3, (y) => y * 40);
  assert.deepEqual(resizeTo(same, 5, 3).data, same.data);
});

test('a phone pair is drawn at full size, before left and after right, with a grey stripe between', () => {
  const [s, ...rest] = baselineSheets({ before: page(390, 844, () => 10), after: page(390, 844, () => 200) });
  assert.equal(rest.length, 0);
  assert.equal(s.scale, 1);
  const img = decodePng(s.png);
  assert.deepEqual([img.width, img.height], [390 * 2 + GAP, 844]);
  assert.deepEqual(at(img, 0, 0), [10, 10, 10, 255]);
  assert.deepEqual(at(img, 389, 843), [10, 10, 10, 255]);
  assert.deepEqual(at(img, 390, 0), [128, 128, 128, 255]);
  assert.deepEqual(at(img, 390 + GAP, 0), [200, 200, 200, 255]);
  assert.deepEqual([s.from, s.to, s.tokens], [0, 843, visualTokens(792, 844)]);
  // One side only (added or removed): one panel, no stripe.
  const [only] = baselineSheets({ after: page(390, 844, () => 200) });
  assert.equal(decodePng(only.png).width, 390);
});

test('a tall computer pair is cut into sheets that cover every row, the same rows of each side, each within the API limits (planted: a dropped last sheet fails)', () => {
  // Each row's grey is its band of 100 rows, so a sheet's first row names the source row it starts at.
  const before = page(1440, 4000, (y) => Math.floor(y / 100));
  const after = page(1440, 3000, (y) => 100 + Math.floor(y / 100));
  const sheets = baselineSheets({ before, after });
  assert.ok(sheets.length > 1);
  assert.equal(sheets[0].from, 0);
  sheets.forEach((s, k) => {
    if (k > 0) assert.equal(s.from, sheets[k - 1].to + 1, 'no row skipped or drawn twice');
    assert.ok(
      s.width <= SHEET_WIDTH && s.height <= SHEET_SIDE && s.tokens <= SHEET_TOKENS,
      `sheet ${k}: ${s.width}x${s.height}, ${s.tokens}`,
    );
    assert.equal(s.tokens, visualTokens(s.width, s.height));
    assert.equal(s.scale, (SHEET_WIDTH - GAP) / 2880);
    const img = decodePng(s.png);
    assert.deepEqual([img.width, img.height], [s.width, s.height]);
    const right = Math.round(1440 * s.scale) + GAP;
    // The first row of each side is that side's own row `from` (a band edge may blend one row, so read the row below).
    assert.equal(at(img, 0, 1)[0], Math.floor((s.from + 2) / 100));
    if (s.from < 3000) assert.equal(at(img, right, 1)[0], 100 + Math.floor((s.from + 2) / 100));
    // Below the shorter page's end, its last row is repeated: the page's own background, never a blank band.
    else assert.equal(at(img, right, 1)[0], 129);
  });
  assert.equal(sheets.at(-1).to, 3999, 'the last sheet ends on the taller page last row');
});
