import { expect, it } from 'vitest';
import type { Arrival } from '../account';
import { namedBySent } from './over-circle';

const T0 = Date.parse('2027-01-01T10:00:00Z');
const came = (id: string, amount: string, after: number): Arrival => ({
  arrivalId: `421614:${id}`,
  kind: 'deposit',
  asset: 'USDC-PERP',
  amount,
  arrivedAt: new Date(T0 + after * 1000).toISOString(),
});
const sent = (hash: string, amount: string, after: number) => ({ hash, amount, at: T0 + after * 1000, fee: '0.2' });

// Catches: one arrival told as two deposits, a deposit that stays on its way for ever, or one told as arrived by somebody else's payment.
it('each that came stands for one that left, by the amount less the fee and the time', () => {
  const list = [
    came('second', '49.8', 400),
    came('first', '49.8', 40),
    came('before', '49.8', -3600),
    came('more', '50', 50),
    came('less', '48', 60),
    { ...came('x', '49.8', 30), arrivalId: 'granted:1' },
  ];
  const named = namedBySent(list, [sent('0xb', '50', 300), sent('0xa', '50', 0), sent('0xc', '50', 500)]);
  expect(named.map((one) => one.arrivalId)).toEqual([
    'circle:0xb',
    'circle:0xa',
    '421614:before',
    '421614:more',
    '421614:less',
    'granted:1',
  ]);
  expect(namedBySent(list, [])).toBe(list);
});
