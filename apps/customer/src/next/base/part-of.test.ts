import { expect, it } from 'vitest';
import { mul, toStep } from './dec.ts';
import { partOf } from './part-of.ts';

/** What `judgeClose` makes of a share. */
const closes = (open: string, share: string, step: string) => toStep(mul(open, share, 'floor'), step, 'floor');

// Catches: a close of one step less than was typed, and more than is open made smaller without a word.
it('closes exactly the coins that were typed', () => {
  for (let steps = 1; steps < 160486; steps += 7) {
    const typed = toStep((steps / 1e5).toFixed(5), '0.00001', 'half-up'),
      part = partOf('1.60486', typed, '1', '0.00001');
    if (!('share' in part) || closes('1.60486', part.share, '0.00001') !== typed) throw new Error(`${typed}: ${JSON.stringify(part)}`);
  }
  expect(partOf('1.60486', '1.60486', '1', '0.00001')).toEqual({ share: '1' });
  expect(partOf('1.60486', '1.60487', '1', '0.00001')).toEqual({ not: 'over' });
  expect(partOf('1.60486', '0.000009', '1', '0.00001')).toEqual({ not: 'step' });
});
it('takes dollars at the price, and never more coins than they pay for', () => {
  const part = partOf('1.60486', '100', '60000', '0.00001');
  expect('share' in part && closes('1.60486', part.share, '0.00001')).toBe('0.00166');
  expect(partOf('1.60486', '96292', '60000', '0.00001')).toEqual({ not: 'over' });
});
