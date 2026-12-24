// @vitest-environment happy-dom
/** A wallet on a network that answers for some coins and not for others. */
import type { BankSpace } from '@intafaced/contracts/bank-spaces-list';
import { afterEach, expect, it, vi } from 'vitest';
import { partnerMemory, withLast } from './reads';

afterEach(() => void vi.useRealTimers());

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

// Catches: exactly $1,000 of Spending gone from "Everything you have" while the partner started again, and back a minute later.
it('never takes an account that held money a moment ago for none, and believes one that says zero', () => {
  vi.useFakeTimers({ now: Date.parse('2026-12-24T10:50:00.000Z') });
  const kept = new Map<string, string>();
  const box = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
  const space = (balance: string, held = true) =>
    ({ assetId: 'USDC', balance, heldAt: held ? { label: 'TEST partner', asOf: '2026-12-24T10:50:00.000Z' } : null }) as BankSpace;
  const says = (memory: ReturnType<typeof partnerMemory>, ...data: BankSpace[]) => memory({ ok: true, data }).ok;
  const page = partnerMemory('ann', box);
  // Nobody ever saw money there: none is none.
  expect(says(page, space('0', false))).toBe(true);
  expect(says(page, space('1000'))).toBe(true);
  expect(says(page, space('0', false))).toBe(false);
  // The account is there again and not filled yet, and a page loaded in that minute doesn't believe it either.
  expect(says(page, space('0'))).toBe(false);
  expect(says(partnerMemory('ann', box), space('0', false))).toBe(false);
  expect(says(partnerMemory('ben', box), space('0', false))).toBe(true);
  expect(says(page, space('1000'))).toBe(true);
  // Somebody spent it all: that is believed at once, and so is none after it.
  expect([says(page, space('0')), says(page, space('0', false))]).toEqual([true, true]);
  // What stays gone is gone.
  expect([says(page, space('5')), says(page)]).toEqual([true, false]);
  vi.advanceTimersByTime(11 * 60_000);
  expect(says(page)).toBe(true);
});
