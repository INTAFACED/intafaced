import { expect, it } from 'vitest';
import { cameElse } from './came-else.ts';

const NOW = Date.parse('2027-01-02T12:00:00Z'),
  BUYER = `0x${'B'.repeat(40)}`;
type Moves = Parameters<typeof cameElse>[1];
const came = (more: Partial<Moves[number]> = {}): Moves[number] => ({
  id: 'in',
  kind: 'receive',
  asset: 'ETH',
  amount: '0.01',
  from: { where: 'outside', address: BUYER },
  to: { where: 'wallet' },
  startedAt: NOW - 60_000,
  state: 'arrived',
  ...more,
});
const back = (more: Partial<Moves[number]> = {}): Moves[number] =>
  came({
    id: 'out',
    kind: 'send',
    from: { where: 'wallet' },
    to: { where: 'somebody', address: BUYER, name: null },
    startedAt: NOW,
    ...more,
  });
const has = [{ asset: 'ETH', amount: '0.5', price: '1500', where: 'wallet' as const }];
const look = (moves: Moves, holdings: Parameters<typeof cameElse>[2] = has, amount = '15') =>
  cameElse({ amount, since: NOW - 3_600_000, now: NOW }, moves, holdings).map((c) => [c.id, c.worth, c.from]);

// Catches: a buyer's coins that nobody tells the seller about, and ones that are sent back a second time.
it('names another coin worth about the price, with whom it goes back to, until it went back', () => {
  expect(look([came()])).toEqual([['in', '15', BUYER.toLowerCase()]]);
  expect(look([came(), back()])).toEqual([]);
  expect(look([came(), back({ state: 'asking' })])).toEqual([]);
  // It never left, so it still can.
  expect(look([came(), back({ state: 'came back' })])).toHaveLength(1);
  expect(look([came(), back({ asset: 'USDC' })])).toHaveLength(1);
});
it('names nothing that wasn’t sent for this, or that lies there no more', () => {
  for (const other of [
    came({ asset: 'USDC' }),
    came({ startedAt: NOW - 7_200_000 }),
    came({ amount: '0.1' }),
    came({ forFees: true }),
    came({ state: 'moving' }),
    came({ kind: 'move', from: { where: 'trading' } }),
    came({ from: { where: 'outside', address: null } }),
  ])
    expect(look([other])).toEqual([]);
  expect(look([came()], [{ ...has[0]!, amount: '0.005' }])).toEqual([]);
  expect(look([came()], [{ ...has[0]!, price: null }])).toEqual([]);
  expect(look([came()], [{ ...has[0]!, where: 'trading' }])).toEqual([]);
});
