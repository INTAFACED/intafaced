import { expect, it } from 'vitest';
import type { Line } from '../../plug/money.ts';
import { cameOrWent } from './outside.ts';

const line = (id: string, over: Partial<Line> = {}): Line => ({
  id,
  at: 1,
  what: 'deposit',
  words: 'USDC received',
  market: null,
  amount: '9',
  state: 'done',
  more: null,
  asset: 'USDC',
  effect: '9',
  fee: '0',
  where: 'trading',
  ...over,
});

// Catches: "+$9 added" on the line of a copied account, for what came into the person's own wallet beside it (seen on the beta).
it('marks only what came to or left what the line counts', () => {
  const all = [
    line('here'),
    line('wallet', { where: 'wallet', aside: true, effect: '0' }),
    line('between', { what: 'transfer' }),
    line('waits', { state: 'on its way' }),
    line('went', { what: 'withdrawal' }),
  ];
  expect(cameOrWent(all).map(({ id }) => id)).toEqual(['here', 'went']);
});
