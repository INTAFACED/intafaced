import { expect, it, vi } from 'vitest';
import type { DiscoveredWallet } from '../../../shared/eip1193';
import { createWalletConnection } from './connection';

const ONE = '0x1111111111111111111111111111111111111111',
  TWO = '0x2222222222222222222222222222222222222222';
type Asked = { method: string; params?: unknown };
const wallet = (rdns: string, answer: (asked: Asked) => unknown) => {
  const request = vi.fn(async (asked: Asked) => answer(asked));
  const one: DiscoveredWallet = { info: { uuid: rdns, name: rdns, rdns, icon: '' }, provider: { request } };
  return { one, request };
};
const methods = (request: { mock: { calls: [Asked][] } }) => request.mock.calls.map(([{ method }]) => method);
/** Its networks come first, so the question itself is a moment later. */
const isAsked = (request: { mock: { calls: [Asked][] } }, times = 1) =>
  vi.waitFor(() => expect(methods(request).filter((one) => one === 'eth_requestAccounts')).toHaveLength(times));

// Catches: a balance that loads for ever. MetaMask was asked and never answered, and the wallet made here could not be opened in its place.
it('goes on with the wallet that was chosen since, and a late yes of the one before changes nothing', async () => {
  let yes: (accounts: string[]) => void = () => {};
  const closed = wallet('io.metamask', ({ method }) =>
      method === 'eth_requestAccounts' ? new Promise((done) => (yes = done)) : '0x66eee',
    ),
    ours = wallet('com.intafaced.wallet', ({ method }) => (method === 'eth_requestAccounts' ? [TWO] : '0x66eee'));
  const connection = createWalletConnection(undefined, { discovery: false });
  const first = connection.connect(closed.one);
  await isAsked(closed.request);
  expect(connection.getState()).toMatchObject({ status: 'connecting', connecting: closed.one });
  await connection.connect(ours.one);
  expect(connection.getState()).toMatchObject({ status: 'connected', connected: ours.one, connecting: null, address: TWO });
  yes([ONE]);
  await first;
  expect(connection.getState()).toMatchObject({ status: 'connected', connected: ours.one, address: TWO, problem: null });
});

// Catches: a locked MetaMask that is pressed twice. It answers the second question with "already asked", the page called it closed, and its person's yes
// to the first one changed nothing (seen with MetaMask 13.61.1).
it('asks a wallet once while it waits for its person, and takes their yes however often they pressed', async () => {
  let yes: (accounts: string[]) => void = () => {};
  let open = 0;
  const locked = wallet('io.metamask', ({ method }) => {
    if (method !== 'eth_requestAccounts') return '0x1';
    if (open++) throw Object.assign(new Error('already pending'), { code: -32002 });
    return new Promise((done) => (yes = done));
  });
  const connection = createWalletConnection(undefined, { discovery: false });
  const pressed = [connection.connect(locked.one), connection.connect(locked.one)];
  await isAsked(locked.request);
  expect(connection.getState()).toMatchObject({ status: 'connecting', problem: null });
  yes([ONE]);
  await Promise.all(pressed);
  expect(connection.getState()).toMatchObject({ status: 'connected', address: ONE, problem: null });
  expect(methods(locked.request).filter((one) => one === 'eth_requestAccounts')).toHaveLength(1);
  // Once it has answered, a later press is a new question.
  open = 0;
  connection.disconnect();
  const again = connection.connect(locked.one);
  await isAsked(locked.request, 2);
  yes([TWO]);
  await again;
  expect(connection.getState()).toMatchObject({ status: 'connected', address: TWO });
});

/** A wallet that stands on another network. `knows`: the one it is asked for is on its list. `adds`: what it says to a network it doesn't know. `isIn`: it let this page in before. */
function elsewhere({
  knows,
  deep = false,
  adds = true,
  switches = true,
  isIn = true,
}: {
  knows: boolean;
  deep?: boolean;
  adds?: boolean;
  switches?: boolean;
  isIn?: boolean;
}) {
  let [chain, listed] = ['0x1', knows];
  return wallet('io.metamask', ({ method, params }) => {
    const [asked] = (params ?? []) as { chainId: string }[];
    if (method === 'eth_requestAccounts') return [ONE];
    if (method === 'eth_accounts') return isIn ? [ONE] : [];
    if (method === 'eth_chainId') return chain;
    if (method === 'wallet_addEthereumChain') {
      if (!adds) throw Object.assign(new Error('no'), { code: 4001 });
      listed = true;
      return null;
    }
    if (!listed)
      throw Object.assign(new Error('unknown'), deep ? { code: -32603, data: { originalError: { code: 4902 } } } : { code: 4902 });
    if (!switches) throw Object.assign(new Error('no'), { code: 4001 });
    chain = asked!.chainId;
    return null;
  });
}
it.each([
  ['knows the network', { knows: true }, 421614, null, false],
  ['never heard of it', { knows: false }, 421614, null, true],
  ['never heard of it, and says so as the phone does', { knows: false, deep: true }, 421614, null, true],
  ['does not want it', { knows: false, adds: false }, 1, 'switchFailed', true],
  ['knows it and stays where it is', { knows: true, switches: false }, 1, 'switchFailed', false],
])('switches in one press when the wallet %s', async (_what, how, ends, problem, added) => {
  const theirs = elsewhere(how),
    connection = createWalletConnection(undefined, { discovery: false });
  await connection.connect(theirs.one);
  await connection.switchNetwork(421614);
  expect(connection.getState()).toMatchObject({ chainId: ends, problem });
  expect(methods(theirs.request).includes('wallet_addEthereumChain')).toBe(added);
});
it('gives a wallet no network that is not on our own list', async () => {
  const theirs = elsewhere({ knows: false }),
    connection = createWalletConnection(undefined, { discovery: false });
  await connection.connect(theirs.one);
  await connection.switchNetwork(8453);
  expect(connection.getState()).toMatchObject({ chainId: 1, problem: 'switchFailed' });
  expect(methods(theirs.request)).not.toContain('wallet_addEthereumChain');
});

// Catches: two more yeses than it takes. MetaMask lets a page in on the networks it knows then, and wants another yes for one that it learns later.
it.each([
  ['a network it never heard of is given before the first yes', { knows: false }, ['wallet_addEthereumChain', 'eth_requestAccounts']],
  [
    'a no to the network still asks whether the page may come in',
    { knows: false, adds: false },
    ['wallet_addEthereumChain', 'eth_requestAccounts'],
  ],
  ['one it knows is asked for nothing more', { knows: true }, ['eth_requestAccounts']],
] as const)('%s', async (_, how, questions) => {
  const theirs = elsewhere({ ...how, isIn: false });
  const connection = createWalletConnection(undefined, { discovery: false });
  await connection.connect(theirs.one);
  expect(connection.getState()).toMatchObject({ status: 'connected', address: ONE });
  expect(methods(theirs.request).filter((one) => one === 'wallet_addEthereumChain' || one === 'eth_requestAccounts')).toEqual(questions);
});
// Catches: a question of MetaMask in front of somebody who has chosen another wallet since.
it('asks nothing more of a wallet that they left while it learned the network', async () => {
  let learned: () => void = () => {};
  const theirs = wallet('io.metamask', ({ method }) => {
      if (method === 'wallet_switchEthereumChain') throw Object.assign(new Error('unknown'), { code: 4902 });
      return method === 'wallet_addEthereumChain' ? new Promise<void>((done) => (learned = done)) : [];
    }),
    ours = wallet('com.intafaced.wallet', ({ method }) => (method === 'eth_requestAccounts' ? [TWO] : '0x14a34'));
  const connection = createWalletConnection(undefined, { discovery: false });
  const first = connection.connect(theirs.one);
  await vi.waitFor(() => expect(methods(theirs.request)).toContain('wallet_addEthereumChain'));
  await connection.connect(ours.one);
  learned();
  await first;
  expect(methods(theirs.request)).not.toContain('eth_requestAccounts');
  expect(connection.getState()).toMatchObject({ status: 'connected', address: TWO });
});
