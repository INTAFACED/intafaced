/** No screen works out by itself when a bill leaves or what holds it back: base/bill-goes.ts does, once for all of them. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const UI = import.meta.dirname;
// What a quote says of a payment that isn't there yet is no bill's state.
const QUOTE = /\bpreview\??\.leavesMs\b/g;
const ITSELF = [
  /\.(leavesAt|leavesMs|releaseFrozen)\b/,
  // A field that is read, and never a `pause()` that is called.
  /\.pause\b(?!\s*[(.])/,
  // The same, taken out of the bill first.
  /\{[^{}=;]*\b(pause|leavesAt|leavesMs|releaseFrozen)\b[^{}=;]*\}\s*=\s/,
];
const decides = (code: string): boolean => {
  const read = code.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '').replace(QUOTE, '');
  return ITSELF.some((one) => one.test(read));
};
it('sees one that decides by itself', () => {
  for (const planted of [
    "if (b.pause === 'paused') return 'Paused';",
    'order.leavesMs ? <p>Leaves {dateOf(order.leavesMs)}</p> : null',
    'const { id, pause } = bill;',
    'const {\n  name,\n  leavesAt,\n} = b;',
    'held: b.releaseFrozen,',
  ])
    expect(decides(planted)).toBe(true);
  for (const fine of ['video.pause();', 'Number(checked.preview.leavesMs ?? 0)', '/** b.pause says it */ billGoes(b, now, frozen)'])
    expect(decides(fine)).toBe(false);
});
it('finds none', () => {
  const files = readdirSync(UI, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !/\.(test|testkit)\./.test(f));
  expect(files.length).toBeGreaterThan(100);
  expect(files.filter((f) => decides(readFileSync(join(UI, f), 'utf8')))).toEqual([]);
});
