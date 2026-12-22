// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const node = vi.hoisted(() => ({ read: vi.fn<() => Promise<unknown>>() }));
vi.mock('../../protocol', async (original) => ({
  ...(await original<typeof import('../../protocol')>()),
  useOwnerReader: () => ({ via: 'wallet', read: node.read }),
}));

import { authoredRefusal } from '../../../shared/api';
import { useWalletRead } from './standing-data';

type Args = Parameters<typeof useWalletRead>;

const POOLS: Args[3] = { status: 'failed', failure: authoredRefusal('error', { key: 'loadFailed' }) };
const COIN: Args[2] = {
  chainId: 42161,
  token: `0x${'a'.repeat(40)}`,
  tokenDecimals: 6,
  address: `0x${'b'.repeat(40)}`,
  asset: 'USDC',
};

// Catches: a wallet that can't be read shows its loading rows again when a coin list arrives late, and the phone's
// wallet page jumps by a line under the finger.
it('keeps saying the wallet could not be read while it asks again, and never for another wallet', async () => {
  const seen: Array<ReturnType<typeof useWalletRead>['read']['data']> = [];
  function Probe({ owner, deposit }: { owner: string; deposit: Args[2] }) {
    seen.push(useWalletRead(owner, 42161, deposit, POOLS).read.data);
    return null;
  }
  const root = createRoot(document.createElement('div'));
  const show = (owner: string, deposit: Args[2]) => act(async () => root.render(<Probe owner={owner} deposit={deposit} />));

  node.read.mockRejectedValue(new Error('no node'));
  await show('0xme', null);
  expect(seen.at(-1)).toEqual({ ok: false });

  let answer: (value: unknown) => void = () => undefined;
  node.read.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  seen.length = 0;
  await show('0xme', COIN);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((data) => data?.ok === false)).toBe(true);

  await show('0xother', COIN);
  expect(seen.at(-1)).toBeNull();

  answer(null);
  act(() => root.unmount());
});
