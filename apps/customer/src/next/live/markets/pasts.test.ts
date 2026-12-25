import { expect, it } from 'vitest';
import { daysKept } from './pasts';

const day = {
  firstDay: '2026-12-22T00:00:00.000Z',
  close: ['100', null, '104.5'],
  since: '2026-01-01T00:00:00.000Z',
  top: { at: '2026-06-01T00:00:00.000Z', price: '200' },
  weekAgo: { at: '2026-12-18T09:00:00.000Z', price: '99' },
};

// Catches: the picture of the market gone for as long as one answer is slow, and "a week" counted from another hour after a reload (25 Dec 2026).
it('keeps the days that are over to their last digit, and not the price of a week ago, whose hour moves on', () => {
  expect(daysKept(JSON.parse(JSON.stringify({ 'BTC-USDC': day })))).toEqual({ 'BTC-USDC': { ...day, weekAgo: null } });
  expect(daysKept({ 'BTC-USDC': { ...day, close: [100] } })).toBeNull();
  expect(daysKept('gone')).toBeNull();
});
