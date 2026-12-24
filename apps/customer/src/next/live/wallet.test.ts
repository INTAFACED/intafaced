// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';

const at = vi.hoisted(() => ({
  user: 'TEST-user' as string | null,
  /** What our service said about the wallet it made; null: nothing yet. */
  said: null as { wallet: object | null; provider: object | null } | null,
  wallets: [] as { info: object; provider: object }[],
  opens: true,
  connect: vi.fn(async (_wallet: { provider: object }) => undefined),
}));
const OURS = { info: { name: 'INTAFACED wallet' }, provider: { TEST: 'ours' } };
const METAMASK = { info: { name: 'MetaMask' }, provider: { TEST: 'metamask' } };
const store = (read: () => unknown) => ({ read, watch: () => () => undefined });

vi.mock('./services', () => ({
  userId: store(() => at.user),
  madeWallet: () => store(() => ({ data: at.said && { value: at.said }, failure: null, at: 0 })),
  made: store(() => at.said),
  walletNow: store(() => ({ status: 'disconnected', wallets: at.wallets, address: null })),
  wallet: { connect: at.connect },
}));
vi.mock('../../features/protocol/embedded-wallet/embedded-provider', () => ({
  announce: () => {
    if (!at.wallets.includes(OURS)) at.wallets = [...at.wallets, OURS];
  },
}));
vi.mock('../../features/protocol/embedded-wallet/announced-wallet', () => ({ announcedWallet: () => (at.opens ? OURS : null) }));

beforeEach(() => {
  vi.resetModules();
  at.connect.mockClear();
  Object.assign(at, { user: 'TEST-user', said: null, wallets: [METAMASK], opens: true });
});
const HAS_OURS = { wallet: {}, provider: {} };
const HAS_NONE = { wallet: null, provider: {} };

// Catches: "Open your wallet" opening somebody's MetaMask, which signs from another address, while their own wallet was still loading.
it.each([
  ['nobody has said yet whether they have one of ours', null, true, null],
  ['they have one of ours', HAS_OURS, true, OURS],
  ['they have none of ours', HAS_NONE, true, METAMASK],
  ['they have one of ours that cannot be opened here', HAS_OURS, false, METAMASK],
])('opens the right wallet when %s', async (_what, said, opens, opened) => {
  Object.assign(at, { said, opens });
  const { connect } = await import('./wallet');
  const refused = await connect();
  if (!opened) expect(refused).toMatchObject({ refused: 'next.wallet_unread' });
  expect(at.connect.mock.calls.every(([one]) => one === opened)).toBe(true);
  expect(at.connect).toHaveBeenCalledTimes(opened === OURS ? 2 : opened ? 1 : 0);
});

it('offers none before theirs has arrived', async () => {
  at.said = HAS_OURS;
  const { suggested } = await import('./wallet');
  expect(suggested()).toBe('unread');
  at.said = HAS_NONE;
  expect(suggested()).toBe(METAMASK);
});
