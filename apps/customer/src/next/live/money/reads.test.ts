// @vitest-environment happy-dom
/** A wallet on a network that answers for some coins and not for others. */
import { expect, it } from 'vitest';
import { withLast } from './reads';

type Seen = Parameters<typeof withLast>[0];
const TOKENS = [{ symbol: 'ETH' }, { symbol: 'USDC' }];
const seen = (rows: Record<string, string>, unread: string[] = []): Seen => ({
  ok: true,
  chainId: 1,
  address: '0xann',
  block: '1',
  asOf: '2026-12-24T07:00:00.000Z',
  rows: Object.entries(rows).map(([symbol, amount]) => ({ symbol, token: symbol === 'ETH' ? null : '0xusdc', amount })),
  unread,
});
const amounts = (one: Seen) => Object.fromEntries(one.rows.map((row) => [row.symbol, row.amount]));

// Catches: the total falling by a coin's whole worth, and coming back ten seconds later, because the network missed one question about it.
it('keeps the last amount of a coin that doesn’t answer, says that it is an old one, and lets it go as soon as it answers', () => {
  const missed = withLast(seen({ ETH: '1' }, ['USDC']), seen({ ETH: '2', USDC: '50' }), TOKENS);
  expect(amounts(missed)).toEqual({ ETH: '1', USDC: '50' });
  expect(missed).toMatchObject({ unread: [], kept: true });

  const gone = withLast(seen({ ETH: '1' }), missed, TOKENS);
  expect(amounts(gone)).toEqual({ ETH: '1' });
  expect(gone.kept).toBeUndefined();
});

it('doesn’t make up a coin that was never read, nor choose between two of one name', () => {
  expect(withLast(seen({ ETH: '1' }, ['USDC']), null, TOKENS).unread).toEqual(['USDC']);
  expect(withLast(seen({ ETH: '1' }, ['USDC']), seen({ ETH: '1' }, ['USDC']), TOKENS).unread).toEqual(['USDC']);
  const twice = withLast(seen({}, ['USDC']), seen({ USDC: '50' }), [...TOKENS, { symbol: 'USDC' }]);
  expect(twice).toMatchObject({ rows: [], unread: ['USDC'] });
});
