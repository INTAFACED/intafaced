// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { HouseIs } from '../columns/kit.tsx';
import { SplitIt, splitOf } from './split-it.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
type Move = Parameters<typeof splitOf>[0];
const paid = (more: Partial<Move> = {}): Move => ({
  kind: 'send',
  state: 'arrived',
  paid: 'card',
  asset: 'USDC',
  amount: '48.2',
  to: { where: 'somebody', address: `0x${'a'.repeat(40)}`, name: 'Warung Sari' },
  ...more,
});

// Catches: friends who are asked for their share of money that came back, never arrived, or went to one of them.
it('splits only what paid a shop or a bill and stayed there', () => {
  expect(splitOf(paid())).toEqual({ amount: '48.2', name: 'Warung Sari' });
  expect(splitOf(paid({ paid: 'bill' }))).not.toBeNull();
  for (const no of [
    { state: 'moving' },
    { returned: true },
    { paid: 'name' },
    { paid: undefined },
    { kind: 'receive' },
    { asset: 'ETH' },
  ] as const)
    expect(splitOf(paid(no as Partial<Move>))).toBeNull();
});
it('opens the form with the sum and the shop, and is not there where nobody can be paid', async () => {
  const open = vi.fn(),
    draw = (pay: object | undefined, amount = '48.2') => {
      const host = document.createElement('div');
      act(() =>
        createRoot(host).render(
          <HouseIs.Provider value={{ plug: { pay }, open } as never}>
            <SplitIt of={{ amount, name: 'Warung Sari' }} className="press" />
          </HouseIs.Provider>,
        ),
      );
      return host.querySelector('button');
    };
  const press = draw({});
  await act(async () => press?.click());
  expect(open.mock.calls[0]?.slice(2, 4)).toEqual(['', { k: 'pay', way: 'split', amount: '48.2', note: 'Warung Sari' }]);
  expect(draw(undefined)).toBeNull();
  expect(draw({}, '0.01')).toBeNull();
});
