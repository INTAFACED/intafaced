import { describe, expect, it } from 'vitest';
import { venueBalanceSchema } from './trade-venue-door.js';

const debt = {
  asset: 'USDC',
  free: '0',
  total: '-2.000001',
  locked: '-2.000001',
  lockedBy: { inOrders: '0', margin: '-2.000001', staked: '0' },
};

describe('a practice copy with more open profit than equity', () => {
  it('reads all holdings without making any of the debt spendable', () => {
    const balances = [debt, { asset: 'BTC', total: '4', locked: '1', free: '3' }];
    expect(venueBalanceSchema.array().parse(balances)).toEqual(balances);
  });

  it.each([
    { asset: 'USDC', total: '10', locked: '-90', free: '100' },
    { asset: 'USDC', total: '-10', locked: '-90', free: '80' },
    { asset: 'USDC', total: '-10', locked: '0', free: '-10' },
    { ...debt, asset: 'BTC' },
    { ...debt, free: '0.000001' },
    { ...debt, locked: '-2' },
    { ...debt, lockedBy: undefined },
    { ...debt, lockedBy: { ...debt.lockedBy, margin: '-2' } },
    { ...debt, lockedBy: { ...debt.lockedBy, inOrders: '1' } },
    { ...debt, lockedBy: { ...debt.lockedBy, staked: '1' } },
    { ...debt, marginFor: { amount: '1', positions: [] } },
  ])('refuses credit or inconsistent debt %#', (row) => {
    expect(venueBalanceSchema.safeParse(row).success).toBe(false);
  });
});
