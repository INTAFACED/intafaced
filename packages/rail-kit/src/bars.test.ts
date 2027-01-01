import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { code128 } from './bars.js';

/** Written by a program that isn't ours: the bars of every sign, and some whole barcodes. */
const theirs = JSON.parse(readFileSync(new URL('./bars.vectors.json', import.meta.url), 'utf8')) as {
  signs: string[];
  whole: Record<string, string>;
};

/** Reads bars as a scanner does, with their table. */
function read(bars: string): string {
  const widths = bars.match(/1+|0+/g)!.map((run) => run.length);
  const signs: number[] = [];
  while (widths.length > 0) signs.push(theirs.signs.indexOf(widths.splice(0, widths.length === 7 ? 7 : 6).join('')));
  expect(signs).not.toContain(-1);
  expect(signs.pop()).toBe(106);
  const check = signs.pop();
  expect(signs.reduce((sum, sign, i) => sum + sign * Math.max(i, 1), 0) % 103).toBe(check);
  let set = { 104: 'b', 105: 'c' }[signs.shift()!];
  let text = '';
  for (const sign of signs) {
    if (set === 'c' && sign < 100) text += String(sign).padStart(2, '0');
    else if (set === 'c' && sign === 100) set = 'b';
    else if (set === 'b' && sign === 99) set = 'c';
    else {
      expect(set === 'b' && sign < 95, `sign ${sign}`).toBe(true);
      text += String.fromCharCode(sign + 32);
    }
  }
  return text;
}

it('the same bars as another program makes', () => {
  expect(Object.keys(theirs.whole).length).toBeGreaterThan(5);
  for (const [text, bars] of Object.entries(theirs.whole)) expect(code128(text)?.length, text).toBeLessThanOrEqual(bars.length);
  for (const text of ['6120200345149064123', '1234567890', 'PJJ123C', '0012345', 'a', '42'])
    expect(code128(text), text).toBe(theirs.whole[text]);
});

it('whatever is in it is read again, letter by letter', () => {
  const signs = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
  const texts = [signs.slice(0, 48).join(''), signs.slice(47).join(''), ...signs];
  let seed = 7;
  const next = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
  for (let i = 0; i < 2000; i += 1)
    texts.push(Array.from({ length: 1 + next(48) }, () => (next(3) === 0 ? signs[next(95)]! : String(next(10)))).join(''));
  for (const text of texts) expect(read(code128(text)!), text).toBe(text);
});

it('what can’t be such a barcode is none', () => {
  for (const text of ['', 'a'.repeat(49), 'é', 'a\n1', '12…']) expect(code128(text), JSON.stringify(text)).toBeNull();
});
