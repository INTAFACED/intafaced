// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import type { Session } from '../../features/session/plain';
import type { DiscoveredWallet } from '../../shared/eip1193';

const ANN = '11111111-1111-4111-8111-111111111111';
const BEN = '22222222-2222-4222-8222-222222222222';
const HERS = `0x${'a'.repeat(40)}`;
const person = (userId: string) => ({ userId, accessToken: `TEST-${userId}`, expiresAt: '2099-01-01T00:00:00.000Z' }) as Session;

const browserHas = (rdns: string, answers: () => Promise<unknown> = async () => [HERS]): DiscoveredWallet => {
  const one: DiscoveredWallet = {
    info: { uuid: rdns, name: rdns, icon: '', rdns },
    provider: { request: async ({ method }) => (method === 'eth_chainId' ? '0x1' : answers()) },
  };
  const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: one }));
  window.addEventListener('eip6963:requestProvider', announce);
  gone.push(() => window.removeEventListener('eip6963:requestProvider', announce));
  return one;
};
const gone: (() => void)[] = [];

/** The page as it opens, or opens again, in the same tab. */
async function opens(session: Session | null) {
  vi.resetModules();
  const { owner, wallet, walletNow } = await import('./services');
  const { pageSession, signOut } = await import('../../features/session/page-session');
  const { startWallet, use } = await import('./wallet');
  if (session) pageSession.commit(session);
  gone.push(startWallet());
  return { owner, wallet, walletNow, pageSession, signOut, use };
}

beforeEach(() => {
  for (const end of gone.splice(0)) end();
  sessionStorage.clear();
  localStorage.clear();
  vi.stubGlobal('fetch', () => new Promise(() => undefined));
});

// Catches: the next person at the same browser saw the positions of the one before them, and traded from that wallet; nothing else notices, because
// both the sign-in and the wallet are right by themselves.
it.each(['com.intafaced.wallet', 'io.metamask'])(
  'closes the wallet (%s) of whoever signs out, so the next person has none',
  async (rdns) => {
    const { owner, pageSession, signOut, use, walletNow } = await opens(person(ANN));
    expect(await use(browserHas(rdns))).toBe('used');
    expect(owner.read()).toEqual({ address: HERS, unknown: false });
    void signOut();
    expect(walletNow.read()).toMatchObject({ status: 'disconnected', connected: null, address: null });
    pageSession.commit(person(BEN));
    expect(owner.read()).toEqual({ address: null, unknown: true });
    expect(sessionStorage.getItem('if.web3.wallet')).toBeNull();
  },
);

it('closes it when another person is in at once, and when the page opens again with nobody in', async () => {
  const metamask = browserHas('io.metamask');
  const first = await opens(person(ANN));
  await first.use(metamask);
  first.pageSession.commit(person(BEN));
  expect(first.owner.read().address).toBeNull();

  first.pageSession.commit(person(ANN));
  await first.use(metamask);
  const again = await opens(null);
  void again.signOut();
  again.pageSession.commit(person(BEN));
  expect(again.walletNow.read()).toMatchObject({ status: 'disconnected', wallets: [metamask] });
  expect(sessionStorage.getItem('if.web3.wallet')).toBeNull();
});

it('takes the wallet we made for them out of the list, and lets none in that answers after they left', async () => {
  const { owner, pageSession, signOut, use, walletNow } = await opens(person(ANN));
  const made = browserHas('com.intafaced.wallet');
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  expect(walletNow.read().wallets).toEqual([made]);
  // from here on nobody brings it any more: it was hers
  gone.pop()!();
  let answer: (accounts: string[]) => void = () => undefined;
  const slow = browserHas('io.metamask', () => new Promise((resolve) => (answer = resolve)));
  await use(made);
  const asked = use(slow);
  await vi.waitFor(() => expect(walletNow.read().status).toBe('connecting'));
  void signOut();
  pageSession.commit(person(BEN));
  answer([HERS]);
  expect(await asked).toBe('silent');
  expect(walletNow.read().wallets).toEqual([slow]);
  expect(owner.read().address).toBeNull();
});

it('takes the wallet they picked last, also when the one before it says no while this one still asks', async () => {
  const { owner, use } = await opens(person(ANN));
  await use(browserHas('com.intafaced.wallet'));
  let no: (why: unknown) => void = () => undefined;
  let yes: (accounts: string[]) => void = () => undefined;
  const first = use(browserHas('io.metamask', () => new Promise((_, reject) => (no = reject))));
  const last = use(browserHas('io.rabby', () => new Promise((resolve) => (yes = resolve))));
  no({ code: 4001 });
  await first;
  yes([`0x${'b'.repeat(40)}`]);
  expect(await last).toBe('used');
  expect(owner.read().address).toBe(`0x${'b'.repeat(40)}`);
});

it('keeps the wallet of the same person: when their page opens again, and in another account of theirs', async () => {
  const metamask = browserHas('io.metamask');
  const first = await opens(person(ANN));
  await first.use(metamask);
  first.pageSession.commit({ ...person(ANN), accessToken: 'TEST-renewed' });
  expect(first.owner.read().address).toBe(HERS);

  const again = await opens(null);
  expect(again.pageSession.getState().restoring).toBe(true);
  again.pageSession.commit(person(ANN));
  await vi.waitFor(() => expect(again.owner.read()).toEqual({ address: HERS, unknown: false }));
});

// Catches: somebody who has a sign-in after all, and stays a visitor on the desk that Chrome drew for one before the server had answered. And a page of
// anybody else that calls them a visitor while that is still being asked.
it('is a visitor’s before the answer only where the page opened as one, and theirs as soon as they are in', async () => {
  for (const ahead of [false, true]) {
    const { owner, pageSession } = await opens(null);
    const { who } = await import('./account');
    if (ahead) (await import('./services')).beginAsVisitor();
    expect(pageSession.getState().restoring).toBe(true);
    expect(who.read()).toMatchObject(ahead ? { is: 'known', value: { as: 'visitor' } } : { is: 'loading' });
    expect(owner.read()).toEqual({ address: null, unknown: !ahead });
    pageSession.commit(person(ANN));
    expect(who.read()).toMatchObject({ is: 'known', value: { as: 'person' } });
    expect(owner.read()).toEqual({ address: null, unknown: true });
  }
});
