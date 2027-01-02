/** Whole dollars. TEST figures. */
import { expect, it } from 'vitest';
import { gapLine } from '../../base/total.ts';
import { many, rough, usable, whole } from './figure.ts';
import { leftOut } from './state.tsx';

// Catches: "$3,599" on Home for a trade that the desk says is worth $3,599.89, because the cents were cut off (seen on the beta).
it('writes whole dollars to the nearest one, never cut off', () => {
  expect(['3599.89', '20121.4', '12020', '497.5'].map((v) => whole(v))).toEqual(['$3,600', '$20,121', '$12,020', '$498']);
  expect([whole('-968.5', true), rough('250.99'), rough('99.99')]).toEqual(['−$969', '+$251', '+$99.99']);
});

// Catches: "$101 can leave" where $100.60 can.
it('never rounds up what somebody can use', () => {
  expect(['100.6', '100', '0.99'].map(usable)).toEqual(['$100', '$100', '$0']);
});

// Catches: a closed trade of 0.00998 BTC listed as "0.0099" and 0.006976 HYPE as "0.00697", with nothing to say that digits are missing (seen on the beta).
it('writes an amount of a coin whole, however little room its list asked for', () => {
  expect(['0.00998', '0.01008', '0.00201', '0.04031'].map((v) => many(v, 4))).toEqual(['0.00998', '0.01008', '0.00201', '0.04031']);
  expect([many('0.006976', 5), many('0.12345678', 4), many('-1234.5678', 4), many('0.0100', 4)]).toEqual([
    '0.006976',
    '0.12345678',
    '−1,234.5678',
    '0.01',
  ]);
});
it('says so where an amount is too long to stand whole', () => {
  expect([many('0.123456789', 4), many('836.965659123', 5), many('0.000000001234', 4), many('-1.123456789', 4)]).toEqual([
    '0.1234…',
    '836.96…',
    '0.0000000012…',
    '−1.123…',
  ]);
  // thousands are never followed by "…" alone, which would read as more of them
  expect([many('15234567.018912', 5), many('15234567', 5), many('1234567890123', 0)]).toEqual([
    '15,234,567.0…',
    '15,234,567',
    '1,234,567,890,123',
  ]);
});

// Catches: "Your wallet for orders couldn’t be read. Our service … by itself couldn’t be read." on Home and in Search, once a gap also said why (#21266).
it('names what is missing in one sentence, and why only on a line of its own', () => {
  const orders = { words: 'Your wallet for orders couldn’t be read', why: 'Its money is still in your wallet.' };
  const base = { words: 'Your wallet on Base couldn’t be read' };
  expect(leftOut([orders])).toBe('Your wallet for orders couldn’t be read.');
  expect(leftOut([base, orders])).toBe('Your wallet on Base and your wallet for orders couldn’t be read.');
  // Catches: "Its trading account isn’t shown couldn’t be read." on Home, for a wallet that was never connected (2 Jan 2027).
  const never = { words: 'This wallet isn’t connected for trading. Its trading account isn’t shown' };
  expect(leftOut([never])).toBe(`${never.words}.`);
  expect(leftOut([never, base, orders])).toBe(`Your wallet on Base and your wallet for orders couldn’t be read. ${never.words}.`);
  expect([base, orders].map(gapLine)).toEqual([base.words, 'Your wallet for orders couldn’t be read. Its money is still in your wallet.']);
});
