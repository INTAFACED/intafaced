import { expect, test } from 'vitest';
import type { Account } from '../../plug.ts';
import { buysWith } from '../../base/free-in.ts';
import { youCanUse } from './can.ts';

const account = (free: string | null) => ({ equity: '100', free }) as Account;

// Catches: "You can use $0.00", or a dash, where the exchange doesn't say how much it is; and an account that is still being read told as one like that.
test('what somebody can use is an amount only where it is known', () => {
  expect(youCanUse(account('12.5'), '12.5')).toBe('You can use $12.50');
  expect(youCanUse(account(null), buysWith(account(null)))).toBe('What you can use isn’t known right now');
  expect(youCanUse(undefined, undefined)).toBe('You can use –');
});

// Catches: "You can use $1,308.85" with 1308.849325 there. Whoever typed that amount was refused, with "You have $1,308.84 to buy with".
test('what somebody can use is never a cent more than there is', () => {
  expect(youCanUse(account('1308.849325'), '1308.849325')).toBe('You can use $1,308.84');
  expect(youCanUse(account('0.009'), '0.009')).toBe('You can use $0.00');
});
