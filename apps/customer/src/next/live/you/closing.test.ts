import { expect, it } from 'vitest';
import { assetIdSchema } from '@intafaced/contracts/asset-id';
import { closingOf } from './closing';

const USDC = assetIdSchema.parse('USDC'),
  ETH = assetIdSchema.parse('ETH');
const closure = { id: 'c', requestedAt: '', effectiveAt: '2027-01-01T00:00:00Z', finalizedAt: null, clientRequestId: 'r' };

// Catches: money left out or rounded away on the page that somebody reads before they give their account up.
it('says all the money that is there, each coin once and to the last digit', () => {
  const { money } = closingOf(
    {
      blockers: [],
      balances: [
        { assetId: USDC, amount: '12.345678' },
        { assetId: USDC, amount: '0.000000000000000001' },
        { assetId: ETH, amount: '0.5' },
      ],
      waitDays: 7,
    },
    null,
  );
  expect(money).toEqual([
    { asset: 'USDC', amount: '12.345678000000000001' },
    { asset: 'ETH', amount: '0.5' },
  ]);
});

// Catches: something the service says no for that the page leaves out, and then offers to close it all the same.
it('names everything that is in the way, also what it has no words for', () => {
  const { inTheWay } = closingOf(
    {
      blockers: [
        { code: 'open_position', count: 2 },
        { code: 'wallet_not_kept', count: 1 },
        { code: 'something_new', count: 1 },
        { code: 'constructor', count: 1 },
      ],
      balances: [],
    },
    { closure: { ...closure, status: 'blocked', blockers: [{ code: 'open_order', count: 1 }] } },
  );
  expect(inTheWay.map(({ words, to }) => [words, to])).toEqual([
    ['2 trades are still open', 'home'],
    ['Only this account opens your wallet', 'wallet'],
    ['Something is still open', null],
    ['Something is still open', null],
  ]);
});
