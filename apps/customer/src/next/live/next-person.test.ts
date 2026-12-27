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

const [MADE, OTHER] = [`0x${'c'.repeat(40)}`, `0x${'d'.repeat(40)}`];
/** Our services: the wallet they made answers when told to, and an account says how much lies in it. */
function serves() {
  const now = { asked: [] as string[], says: null as ((address: string) => void) | null };
  const status = (address: string) => ({
    wallet: {
      address,
      providerWalletId: 'w',
      provider: 'turnkey',
      idempotencyKey: 'k',
      createdAt: '2026-12-01T00:00:00.000Z',
      test: false,
      holdsKey: false,
    },
    provider: { id: 'turnkey', displayName: 'P', test: false, capabilities: { export: true, recovery: true } },
    gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
  });
  vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input), 'http://test');
    if (url.pathname.endsWith('embeddedWallet.status'))
      return new Promise((go) => (now.says = (address) => go(Response.json({ result: { data: status(address) } }))));
    // Questions of one moment go out together, and each is answered by itself.
    const asks = url.pathname.endsWith('/together') ? url.searchParams.getAll('ask') : [url.href];
    const answers = asks.map((ask) => {
      const one = new URL(ask, 'http://test');
      const whose = one.searchParams.get('owner');
      if (!one.pathname.endsWith('/venue/balances') || !whose) return { status: 503, body: { message: 'TEST: not served here' } };
      now.asked.push(whose);
      const total = whose === MADE ? '7' : '3';
      const value = [{ asset: 'USDC', free: total, locked: '0', total }];
      return { status: 200, body: { venueId: 'v', value, asOf: new Date().toISOString() } };
    });
    return Promise.resolve(
      asks[0] === url.href ? Response.json(answers[0]!.body, { status: answers[0]!.status }) : Response.json({ answers }),
    );
  });
  return now;
}
/** A page on which somebody looks at what lies in their account. */
async function looks(userId: string) {
  for (const end of gone.splice(0)) end();
  // A new tab: the one before it kept its wallet for itself.
  sessionStorage.clear();
  const page = await opens(person(userId));
  // The exchange is read through us, as on the beta, so no answer of it is waited for first.
  (await import('../../shared/kept-here')).keptHere.set('venue-reads-through-us', '1');
  const { balances } = await import('./account');
  const { read } = await import('./services');
  const { derive } = await import('./store');
  const view = derive((get) => balances(get));
  gone.push(view.watch(() => undefined));
  return {
    ...page,
    /** What was asked of this address is here, whoever may see it. */
    came: (address: string) => read(`b:${address}`, () => new Promise(() => undefined), 60_000).read().data !== null,
    held: () => ('value' in view.read() ? (view.read() as { value: { total: string }[] }).value.map((one) => one.total) : null),
  };
}

// Catches: every opening of the app waiting for the address of a wallet, which never changes, before it asks for anything of the account behind it. And a
// page that shows, or counts, what lies behind the address of the last visit before that address is confirmed.
it('asks for the account of the last visit at once, and tells nothing of it until the wallet says the same address', async () => {
  const server = serves();
  const first = await looks(ANN);
  await vi.waitFor(() => server.says!(MADE));
  await vi.waitFor(() => expect(first.held()).toEqual(['7']));

  [server.asked.length, server.says] = [0, null];
  const again = await looks(ANN);
  await vi.waitFor(() => expect(server.asked).toEqual([MADE]));
  await vi.waitFor(() => expect(again.came(MADE)).toBe(true));
  expect([again.held(), again.owner.read()]).toEqual([null, { address: null, unknown: true }]);
  server.says!(MADE);
  await vi.waitFor(() => expect(again.held()).toEqual(['7']));
  expect(server.asked).toEqual([MADE]);

  // Another address after all: what was read ahead is never told as theirs.
  [server.asked.length, server.says] = [0, null];
  const moved = await looks(ANN);
  await vi.waitFor(() => expect(server.asked).toEqual([MADE]));
  server.says!(OTHER);
  await vi.waitFor(() => expect(moved.held()).toEqual(['3']));
  expect(moved.owner.read().address).toBe(OTHER);

  // And nobody else at this browser asks for it.
  [server.asked.length, server.says] = [0, null];
  const ben = await looks(BEN);
  await vi.waitFor(() => expect(server.says).not.toBeNull());
  expect([server.asked, ben.held()]).toEqual([[], null]);
});
