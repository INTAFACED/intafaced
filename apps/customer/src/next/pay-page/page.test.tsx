// @vitest-environment happy-dom
import type { Arrived, Page, Payment, Purchase } from '@intafaced/get-paid-contract';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('../ui/glass/pool', () => ({
  Pool: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pane: ({ children, className }: { children: ReactNode; className?: string }) => <section className={className}>{children}</section>,
}));
import { addressKeys, boughtHere, keepAddress, madeKey, privateLink, rememberBought } from './calls';
import { inviteFor, keepInvite } from '../get-paid/invite';
import { PayPage } from './page';
import { openAddress, openMade } from './wallets';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const CODE = 'abcdefghijkl',
  ID = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11',
  KEY = 'k'.repeat(43),
  AT = '2026-12-31T05:00:00.000Z',
  WALLET = `0x${'ab'.repeat(20)}`,
  OTHER = `0x${'ee'.repeat(20)}`;
const leader = { handle: 'maya', since: AT, wallet: WALLET, trading: null };
const page = (more: Partial<Page> = {}): Page => ({
  code: CODE,
  kind: 'member',
  title: 'Morning calls',
  amount: '50',
  every: 'minute',
  freeDays: 0,
  months: 12,
  leader,
  group: { chat: 'telegram', title: 'The room', ready: true },
  invoice: null,
  shop: null,
  dueAt: null,
  shut: null,
  network: { name: 'Base Sepolia', chainId: 84532, token: WALLET, coin: 'USDC' },
  practice: true,
  ...more,
});
const payment = (more: Partial<Payment> = {}): Payment => ({
  id: ID,
  how: 'wallet',
  n: 1,
  amount: '50',
  state: 'arrived',
  why: null,
  final: false,
  startsAt: AT,
  payBefore: AT,
  covers: { from: AT, until: AT },
  transaction: null,
  back: '0',
  backComing: '0',
  paidAt: null,
  backAt: null,
  ...more,
});
const purchase = (more: Partial<Purchase> = {}): Purchase => ({
  id: ID,
  code: CODE,
  title: 'Morning calls',
  kind: 'member',
  leader,
  amount: '50',
  every: 'minute',
  state: 'on',
  paidUntil: AT,
  outAt: null,
  next: null,
  asks: null,
  off: '0',
  seat: { chat: 'telegram', title: 'The room', state: 'in', door: null },
  payments: [payment()],
  address: null,
  can: ['stop'],
  createdAt: AT,
  ...more,
});

let root: Root | null = null;
const asked: { path: string; key: string | null; body: string }[] = [];
/** Opens the page at this address, with a service that says this. Null: it can't be reached. */
async function open(address: string, says: { page: Page | null | 404; purchase?: Purchase; arrived?: Arrived }): Promise<HTMLElement> {
  history.replaceState(null, '', address);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, { headers, body = '' }: { headers: Record<string, string>; body?: string }) => {
      asked.push({ path, key: headers['x-get-paid-key'] ?? null, body });
      const of = path.includes('/buys/') ? (says.purchase ?? 404) : (says.arrived ?? says.page);
      if (of === null) throw new TypeError('fetch failed');
      return of === 404
        ? new Response(JSON.stringify({ error: { code: 'get_paid.not_found', message: 'There is nothing here.' } }), { status: 404 })
        : new Response(JSON.stringify(of));
    }),
  );
  const at = document.createElement('div');
  document.body.append(at);
  root = createRoot(at);
  await act(async () => root?.render(<PayPage />));
  await sees(() => expect(at.textContent).not.toMatch(/Loading/));
  return at;
}
/** It ends a test that waits for something that never comes, on a busy machine too. */
function sees(check: () => void): Promise<void> {
  // Whatever came in the meantime is drawn first.
  const drawn = async () => {
    await act(async () => undefined);
    check();
  };
  return vi.waitFor(drawn, { timeout: 20_000 });
}
const button = (at: HTMLElement, words: string) => [...at.querySelectorAll('button')].find((b) => b.textContent === words);

beforeEach(() => {
  keepInvite(CODE, null);
  // The page also keeps it in memory, for a browser that keeps nothing.
  rememberBought(CODE, null);
  localStorage.clear();
  localStorage.setItem('if.getpaid.addresses', '[]');
  asked.length = 0;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

test.each([
  ['a wrong link', '/pay/abcdefghijkx', 404 as const, 'Link not found'],
  ['no code at all', '/pay/x', 404 as const, 'Link not found'],
  ['one that has ended', `/pay/${CODE}`, page({ shut: 'ended' }), 'This link has ended'],
  ['one that takes nobody new', `/pay/${CODE}`, page({ shut: 'closed' }), 'Closed to new members'],
  ['an invoice that is paid', `/pay/${CODE}`, page({ kind: 'invoice', every: null, group: null, shut: 'paid' }), 'Already paid'],
  ['one that is too late', `/pay/${CODE}`, page({ kind: 'invoice', every: null, group: null, shut: 'overdue' }), 'Payment link expired'],
  ['one whose seller is paid into another wallet by now', `/pay/${CODE}`, page({ shut: 'moved' }), 'This link is out of date'],
  ['one whose seller has paused their links', `/pay/${CODE}`, page({ shut: 'paused' }), 'This link is paused'],
  ['a service that sends nothing', `/pay/${CODE}`, page({ shut: 'service' }), 'Payments are paused right now'],
  ['a service that is off', `/pay/${CODE}`, null, 'This page can’t be loaded right now'],
])('%s says so, offers nothing to pay, and says which money this is', async (_, address, says, title) => {
  const at = await open(address, { page: says });
  expect([...at.querySelectorAll('h1, h2')].map((h) => h.textContent)).toContain(title);
  // The other language is no way to pay.
  expect(at.querySelectorAll('button:not(.speech-switch)')).toHaveLength(0);
  expect(at.textContent).toContain('Simulated funds. No real dollars move.');
});

test('whoever thinks of joining reads what its seller lost trading, before the price asks for anything', async () => {
  const trading = {
    address: WALLET,
    from: '2026-08-08T09:14:00.000Z',
    to: '2026-12-30T00:00:00.000Z',
    whole: true,
    made: '-1204.11',
    record: 'one',
    madeUp: false,
  };
  const at = await open(`/pay/${CODE}`, { page: page({ leader: { ...leader, trading } }) });
  expect(at.textContent).toContain('Lost $1,204.11 trading, after all fees');
  // Where the whole record is, the front door says. While it doesn't, no link leads nowhere.
  expect(at.textContent).not.toContain('See all trades');
});
test('before anybody signs it says how long the first one lasts, and the most a signature allows', async () => {
  const at = await open(`/pay/${CODE}`, { page: page() });
  expect(at.querySelector('.gp-price')?.textContent).toBe('$50a minute, the first lasts 3 minutes');
  expect(at.querySelector('.gp-steps')?.textContent).toContain('At most $150 over 3 payments, and nothing else. No charge yet.');
  expect(at.textContent).toContain('Simulated funds. No real dollars move.');
});

test('the private link opens the purchase in a browser that never saw it, with Stop, and leaves the address at once', async () => {
  const at = await open(`/pay/${CODE}?a=1#mine=${ID}.${KEY}`, { page: page(), purchase: purchase() });
  await sees(() => expect(button(at, 'Cancel membership')).toBeDefined());
  expect(location.pathname + location.search + location.hash).toBe(`/pay/${CODE}?a=1`);
  expect(boughtHere(CODE)).toEqual({ id: ID, key: KEY, kept: true });
  expect(asked.filter((a) => a.path.includes('/buys/')).every((a) => a.key === KEY)).toBe(true);
  await act(async () => root?.unmount());
  const again = await open(`/pay/${CODE}`, { page: page(), purchase: purchase() });
  await sees(() => expect(button(again, 'Cancel membership')).toBeDefined());
});

test('a link with something else behind the # opens the page of the seller', async () => {
  const at = await open(`/pay/${CODE}#mine=${ID}.short`, { page: page() });
  expect([boughtHere(CODE), button(at, 'Cancel membership')]).toEqual([null, undefined]);
});

test('money that the network could still take back isn’t green yet', async () => {
  const is = (at: HTMLElement) => [...at.querySelectorAll('.gp-steps li')].find((l) => l.textContent?.startsWith('$50 to'));
  const link = `/pay/${CODE}#mine=${ID}.${KEY}`;
  const at = await open(link, { page: page(), purchase: purchase() });
  await sees(() => expect(is(at)?.getAttribute('data-is')).toBe('soon'));
  await act(async () => root?.unmount());
  const later = await open(link, { page: page(), purchase: purchase({ payments: [payment({ state: 'paid', final: true })] }) });
  await sees(() => expect(is(later)?.getAttribute('data-is')).toBe('done'));
});

test('after a stop it shows what was paid, what is taken back in one line, and nothing that nobody signed', async () => {
  const more = (n: number, state: Payment['state']) => payment({ id: ID.replace('6f', `0${n}`), n, state });
  const at = await open(`/pay/${CODE}#mine=${ID}.${KEY}`, {
    page: page(),
    purchase: purchase({ state: 'ends', can: [], payments: [payment(), more(2, 'stopping'), more(3, 'stopping'), more(4, 'to_sign')] }),
  });
  await sees(() => expect(at.querySelectorAll('.gp-pays li')).toHaveLength(2));
  expect(at.querySelector('.gp-pays')?.textContent).toContain('2 more paymentsCanceling$100');
  expect(at.querySelectorAll('.gp-steps li')).toHaveLength(3);
});

const press = async (at: HTMLElement, words: string) => {
  await sees(() => expect(button(at, words)?.disabled).toBe(false));
  await act(async () => button(at, words)?.click());
};

// Catches: somebody who paid, closed the page and can never stop it, because nobody told them what to keep.
test('right after paying it asks once to keep the private link, and the link is the one that opens it', async () => {
  const copied = vi.fn(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: copied }, configurable: true });
  rememberBought(CODE, { id: ID, key: KEY });
  const at = await open(`/pay/${CODE}`, { page: page(), purchase: purchase() });
  await sees(() => expect(at.textContent).toContain('Save this link to manage or cancel your membership.'));
  await press(at, 'Copy private link');
  expect(copied).toHaveBeenCalledWith(privateLink(CODE, { id: ID, key: KEY }));
  expect(at.textContent).not.toContain('Save this link');
  await act(async () => root?.unmount());
  const again = await open(`/pay/${CODE}`, { page: page(), purchase: purchase() });
  await sees(() => expect(button(again, 'Cancel membership')).toBeDefined());
  expect(again.textContent).not.toContain('Save this link');
});

// Catches: the key of a purchase in an address or in what is sent, from where it gets into logs and lists.
test('a new link ends the old one, and no key ever stands in an address or in what is sent', async () => {
  const at = await open(`/pay/${CODE}#mine=${ID}.${KEY}`, { page: page(), purchase: purchase() });
  await press(at, 'Create new link');
  await sees(() => expect(boughtHere(CODE)?.key).not.toBe(KEY));
  const now = boughtHere(CODE);
  expect(now?.next).toBeUndefined();
  const change = asked.find((a) => a.path.endsWith('/key'));
  expect([change?.key, change?.body]).toEqual([KEY, expect.stringMatching(/^{"browser":"[0-9a-f]{64}"}$/)]);
  for (const { path, body } of asked) for (const secret of [KEY, now?.key ?? KEY]) expect(`${path} ${body}`).not.toContain(secret);
});

// Catches: locked out of one's own purchase, because the answer to the change of its key got lost on the way.
test('when the answer to that is lost, whichever of the two keys holds opens it', async () => {
  const next = 'n'.repeat(43);
  rememberBought(CODE, { id: ID, key: KEY, next });
  const at = await open(`/pay/${CODE}`, { page: page() });
  await sees(() => expect(boughtHere(CODE)).toEqual({ id: ID, key: next }));
  expect(button(at, 'Cancel membership')).toBeUndefined();
});

/** Three months for this wallet, ready to be signed. */
async function toSign(wallet: string, inDays = 0, since = Date.now()) {
  const now = Math.floor(since / 1000) + inDays * 86_400;
  const fields = { from: 'address', to: 'address', value: 'uint256', validAfter: 'uint256', validBefore: 'uint256', nonce: 'bytes32' };
  return Promise.all(
    [0, 1, 2].map(async (i) => {
      const [id, at] = [ID.replace(/.$/, String(i + 1)), now + i * 30 * 86_400];
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`get-paid:number:${id}`));
      const pays = payment({ id, n: i + 1, state: 'to_sign', startsAt: new Date(at * 1000).toISOString() });
      pays.payBefore = new Date((at + (i === 0 ? 3_600 : 3 * 86_400)) * 1000).toISOString();
      const typedData = {
        domain: { name: 'USD Coin', version: '2', chainId: 84532, verifyingContract: WALLET },
        primaryType: 'TransferWithAuthorization',
        types: { TransferWithAuthorization: Object.entries(fields).map(([name, type]) => ({ name, type })) },
        message: {
          from: wallet,
          to: WALLET,
          value: '50000000',
          validAfter: String(at - 1),
          validBefore: String(Date.parse(pays.payBefore) / 1000),
          nonce: `0x${Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')}`,
        },
      };
      return { pays, sign: { id, typedData } };
    }),
  );
}

// Catches: a second purchase, or more months than the page said, for whoever presses again because the answer to the first press got lost.
test('pressed again after a lost answer it finds what was signed, and signs nothing more', async () => {
  const calls: { path: string; body: { id?: string; signatures?: unknown[] } }[] = [];
  const month = page({ every: 'month' });
  let wallet = '',
    signed = false;
  const unanswered = () => new Response(JSON.stringify({ code: 'edge.unanswered', message: 'It may have gone through.' }), { status: 502 });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, { method, body = '{}' }: { method: string; body?: string }) => {
      const says = JSON.parse(body);
      if (method === 'POST') calls.push({ path, body: says });
      if (path.endsWith('/sign')) signed = true;
      if (path.includes('/open/buys/')) return unanswered();
      if (method === 'GET') return new Response(JSON.stringify(month));
      wallet = says.wallet;
      const all = await toSign(wallet);
      const payments = all.map(({ pays }) => payment({ ...pays, state: signed ? 'planned' : 'to_sign' }));
      const purchased = purchase({ id: says.id ?? ID, every: 'month', state: signed ? 'on' : 'to_sign', payments });
      return new Response(
        JSON.stringify(path.endsWith('/buys') ? { purchase: purchased, toSign: all.map((a) => a.sign) } : { has: '600' }),
      );
    }),
  );
  history.replaceState(null, '', `/pay/${CODE}`);
  const at = document.createElement('div');
  document.body.append(at);
  root = createRoot(at);
  await act(async () => root?.render(<PayPage />));
  await press(at, 'Use a new wallet with $600');
  const pays = () => button(at, 'Authorize and join');
  for (const times of [1, 2]) {
    await sees(() => expect(pays()?.disabled).toBe(false));
    await act(async () => pays()?.click());
    await sees(() => expect(calls.filter((c) => c.path.endsWith('/buys'))).toHaveLength(times));
  }
  // To its end: the button goes as soon as it says that it works, and what the press still does would use up the place of the next test.
  await sees(() => expect(at.textContent).toContain('Membership active'));
  const [made, again] = calls.filter((c) => c.path.endsWith('/buys'));
  expect(again?.body.id).toBe(made?.body.id);
  expect(calls.filter((c) => c.path.endsWith('/sign')).map((c) => c.body.signatures?.length)).toEqual([3]);
  expect(boughtHere(CODE)?.id).toBe(made?.body.id);
});

// Catches: a place that is passed on with the address, and a first payment on a day that nobody read before they signed.
test.each([
  ['a place that waits', false],
  ['one that somebody else has', true],
])('whoever comes by a link of their own finds %s', async (_, used) => {
  const calls: { path: string; body: { invite?: string; signatures?: unknown[] } }[] = [];
  const month = page({ every: 'month', freeDays: 7, shut: 'closed' });
  // They were a member here before, and that is over.
  rememberBought(CODE, { id: ID, key: KEY });
  let signed = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, { method, body = '{}' }: { method: string; body?: string }) => {
      const says = JSON.parse(body);
      if (method === 'POST') calls.push({ path, body: says });
      if (path.includes('/pages/') && method === 'GET') return new Response(JSON.stringify(month));
      if (path.endsWith('/dollars')) return new Response(JSON.stringify({ has: '600' }));
      if (method === 'GET')
        return new Response(JSON.stringify(purchase({ every: 'month', state: signed ? 'on' : 'over', payments: [], can: [] })));
      signed ||= path.endsWith('/sign');
      if (used)
        return new Response(JSON.stringify({ error: { code: 'get_paid.not_found', message: 'There is nothing here.' } }), { status: 404 });
      const all = await toSign(says.wallet ?? WALLET, 9);
      const made = purchase({ id: says.id ?? ID, every: 'month', state: 'to_sign', payments: all.map((a) => a.pays) });
      return new Response(
        JSON.stringify(path.endsWith('/buys') ? { purchase: made, toSign: all.map((a) => a.sign) } : { ...made, state: 'on' }),
      );
    }),
  );
  history.replaceState(null, '', `/pay/${CODE}?for=place_of-sam&a=1`);
  const at = document.createElement('div');
  document.body.append(at);
  root = createRoot(at);
  await act(async () => root?.render(<PayPage />));
  expect(location.pathname + location.search).toBe(`/pay/${CODE}?a=1`);
  await sees(() => expect(at.textContent).toContain('@maya invited you.'));
  expect(at.textContent).not.toContain('Free trial');
  expect(at.textContent).toContain('On your paid-until date, and nothing before it.');
  expect(at.textContent).not.toContain('Charged when you’ve joined');
  expect(calls).toHaveLength(0);
  await press(at, 'Use a new wallet with $600');
  if (used) {
    await sees(() => expect(at.textContent).toContain('Ask them for it. Nothing was charged.'));
    expect(button(at, 'Authorize and join')).toBeUndefined();
    await press(at, 'Join as a new member');
    await sees(() => expect(at.textContent).toContain('Closed to new members'));
    expect(inviteFor(CODE)).toBeUndefined();
    return;
  }
  await sees(() => expect(at.textContent).toMatch(/Your membership is paid until .+\. The first \$50 is charged that day/));
  expect(calls.filter((c) => c.path.endsWith('/buys')).map((c) => c.body.invite)).toEqual(['place_of-sam']);
  expect(calls.some((c) => c.path.endsWith('/sign'))).toBe(false);
  await press(at, 'Authorize and join');
  await sees(() => expect(calls.filter((c) => c.path.endsWith('/sign')).map((c) => c.body.signatures?.length)).toEqual([3]));
  await sees(() => expect(inviteFor(CODE)).toBeUndefined());
  // Signed, and still no word of money that leaves today.
  expect(at.textContent).not.toContain('Charged when you’ve joined');
});

// Catches: somebody who reads "7 days free", had them before, and is charged at once by the same press.
test('whoever had their free days here reads that the first payment goes now, before anything is signed', async () => {
  const month = page({ every: 'month', freeDays: 7 });
  const since = Date.now();
  let signed = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, { method, body = '{}' }: { method: string; body?: string }) => {
      const says = JSON.parse(body);
      if (path.endsWith('/dollars')) return new Response(JSON.stringify({ has: '600' }));
      if (path.endsWith('/sign')) signed++;
      if (path.includes('/pages/') && method === 'GET') return new Response(JSON.stringify(month));
      const all = await toSign(says.wallet ?? WALLET, 0, since);
      const made = purchase({ id: says.id ?? ID, every: 'month', freeDays: 0, state: 'to_sign', payments: all.map((a) => a.pays) });
      return new Response(
        JSON.stringify(path.endsWith('/buys') ? { purchase: made, toSign: all.map((a) => a.sign) } : { ...made, state: 'on' }),
      );
    }),
  );
  history.replaceState(null, '', `/pay/${CODE}`);
  const at = document.createElement('div');
  document.body.append(at);
  root = createRoot(at);
  await act(async () => root?.render(<PayPage />));
  await sees(() => expect(at.textContent).toContain('Free trial7 days'));
  await press(at, 'Use a new wallet with $600');
  await sees(() => expect(button(at, 'Authorize and join')).toBeDefined());
  await press(at, 'Authorize and join');
  await sees(() => expect(at.textContent).toContain('You’ve already used your free trial. The first $50 is due now.'));
  expect([signed, at.textContent?.includes('Free trial')]).toEqual([0, false]);
  await press(at, 'Authorize and join');
  await sees(() => expect(signed).toBe(1));
});

// Catches: a wallet that signs a price, or a month, that the page never showed.
test.each([
  ['the price rises at this moment', { amount: '80', cheaper: false, done: false }],
  ['the price fell', { amount: '50', cheaper: true, done: false }],
  ['the lower price was signed by the press before', { amount: '50', cheaper: true, done: true }],
])('going on when %s signs nothing else than was shown', async (_, { amount, cheaper, done }) => {
  const sent: string[][] = [];
  const since = Date.now();
  let [wallet, asked] = ['', false];
  const of = (all: Awaited<ReturnType<typeof toSign>>, more: Partial<Purchase>) =>
    purchase({
      every: 'month',
      asks: cheaper ? 'cheaper' : 'again',
      ...more,
      payments: [payment({ id: ID.replace(/.$/, '9'), n: 0, state: 'paid' }), ...all.map((a) => a.pays)],
    });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, { body = '{}' }: { body?: string }) => {
      const says = JSON.parse(body);
      if (path.endsWith('/dollars')) {
        wallet = says.wallet;
        return new Response(JSON.stringify({ has: '600' }));
      }
      if (path.includes('/pages/')) return new Response(JSON.stringify(page({ every: 'month' })));
      const all = await toSign(wallet || WALLET, 0, since);
      // The next one was signed at a higher price before, and the two after it by nobody.
      if (cheaper && all[0]) all[0].pays = payment({ ...all[0].pays, amount: '60', state: 'planned' });
      if (path.endsWith('/sign')) sent.push(says.signatures.map((s: { id: string }) => s.id));
      asked ||= path.endsWith('/words');
      const now = of(all, asked ? { amount, ...(done ? { asks: null } : {}) } : {});
      return new Response(
        JSON.stringify(path.endsWith('/words') ? { purchase: now, toSign: all.slice(done ? 1 : 0).map((a) => a.sign) } : now),
      );
    }),
  );
  rememberBought(CODE, { id: ID, key: KEY, kept: true });
  // The wallet that was made here opens by itself.
  madeKey.keep(`0x${'1'.repeat(64)}`);
  history.replaceState(null, '', `/pay/${CODE}`);
  const at = document.createElement('div');
  document.body.append(at);
  root = createRoot(at);
  await act(async () => root?.render(<PayPage />));
  const does = cheaper ? 'Authorize lower price' : 'Renew';
  await sees(() => expect(button(at, does)).toBeDefined());
  await press(at, does);
  if (done) await sees(() => expect(button(at, does)).toBeUndefined());
  else if (cheaper) await sees(() => expect(sent).toEqual([[ID.replace(/.$/, '1')]]));
  else await sees(() => expect(at.textContent).toContain('The price just changed. Review it again. Nothing was signed.'));
  expect(sent).toHaveLength(cheaper && !done ? 1 : 0);
});

// Catches: a member who bought from the seller, and whose next months are signed to somebody else.
test.each([
  ['the link names another address than the page', `#to=${WALLET}`, OTHER],
  ['they bought it from another wallet', '', WALLET],
])('going on signs nothing when %s', async (_, hash, boughtFrom) => {
  let wallet = '';
  const went: string[] = [];
  const named = { ...leader, wallet: OTHER };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, { body = '{}' }: { body?: string }) => {
      if (path.endsWith('/dollars')) {
        ({ wallet } = JSON.parse(body));
        return new Response(JSON.stringify({ has: '600' }));
      }
      if (path.includes('/pages/')) return new Response(JSON.stringify(page({ every: 'month', leader: named })));
      if (path.endsWith('/sign')) went.push(path);
      const all = await toSign(wallet || WALLET);
      for (const { sign } of all) sign.typedData.message.to = OTHER;
      const now = purchase({
        every: 'month',
        asks: 'again',
        leader: { ...leader, wallet: boughtFrom },
        payments: [payment({ id: ID.replace(/.$/, '9'), n: 0, state: 'paid' }), ...all.map((a) => a.pays)],
      });
      return new Response(JSON.stringify(path.endsWith('/words') ? { purchase: now, toSign: all.map((a) => a.sign) } : now));
    }),
  );
  rememberBought(CODE, { id: ID, key: KEY, kept: true });
  madeKey.keep(`0x${'1'.repeat(64)}`);
  history.replaceState(null, '', `/pay/${CODE}${hash}`);
  const at = document.createElement('div');
  document.body.append(at);
  root = createRoot(at);
  await act(async () => root?.render(<PayPage />));
  await press(at, 'Renew');
  await sees(() => expect(at.textContent).toContain('This page names another address than the seller gave. Nothing was signed.'));
  expect(went).toEqual([]);
});

test('a page for real money makes no wallet of its own', async () => {
  vi.stubEnv('VITE_MONEY', 'real');
  vi.resetModules();
  const { openMade } = await import('./wallets');
  await expect(openMade()).rejects.toThrow('makes no wallet');
  vi.unstubAllEnvs();
});

// Catches: a page that asks a service that says no again and again, as fast as it answers.
test('the wallet made here opens by itself once, and a no is asked again only by a press', async () => {
  await openMade();
  const at = await open(`/pay/${CODE}#mine=${ID}.${KEY}`, { page: page(), purchase: purchase() });
  const dollars = () => asked.filter(({ path }) => path.endsWith('/dollars')).length;
  await sees(() => expect(dollars()).toBe(1));
  await sees(() => expect(asked.filter(({ path }) => path.includes('/buys/')).length).toBeGreaterThan(2));
  expect(dollars()).toBe(1);
  expect(at.querySelector('.warn')?.textContent).toBeTruthy();
});

const once = { kind: 'once', every: null, seat: null, paidUntil: null } as const;
// Catches: a guest who waits at a counter for money that the shop has already, money that the network took back and still reads "Paid", and "on its way" for money that went somewhere else.
test.each([
  ['in a block and not certain', purchase({ ...once, payments: [payment()] }), 'Received', 'Payment ID', 'the network could still undo it'],
  [
    'taken back by the network',
    purchase({ ...once, state: 'going', payments: [payment({ state: 'sending', undone: true, paidAt: null, transaction: null })] }),
    'Not paid yet',
    'received it',
    'The network took this payment back',
  ],
  ['certain', purchase({ ...once, payments: [payment({ state: 'paid', final: true })] }), 'Paid', 'Sending'],
  [
    'spent on something else first',
    purchase({ ...once, state: 'going', payments: [payment({ state: 'held', why: 'money', transaction: null })] }),
    'Insufficient funds',
    'Sending',
  ],
  [
    'kept back by a freeze',
    purchase({ ...once, state: 'paused', payments: [payment({ state: 'held', why: 'paused', transaction: null })] }),
    'Paused',
    'Sending',
  ],
  [
    'signed for later, while nobody has agreed to it yet',
    purchase({ ...once, state: 'paused', payments: [payment({ state: 'planned', why: 'paused', transaction: null })] }),
    'Check in progress',
    'frozen',
  ],
])('one payment that is %s says so', async (_, bought, title, never, also = '') => {
  const at = await open(`/pay/${CODE}#mine=${ID}.${KEY}`, { page: page({ kind: 'once', every: null, group: null }), purchase: bought });
  await sees(() => expect(at.querySelector('.gp-act h2')?.textContent).toBe(title));
  expect(at.querySelector('.gp-act')?.textContent).not.toContain(never);
  expect(at.textContent).toContain(also);
});
// Catches: "Goes by itself" under a sentence that says it is still being checked.
test('the next payment is only said to go by itself once somebody has agreed to it', async () => {
  const next = { at: AT, amount: '50', soon: false },
    later = purchase({
      state: 'paused',
      paidUntil: null,
      next,
      payments: [payment({ state: 'planned', why: 'paused', transaction: null })],
    }),
    says = { page: page(), purchase: later },
    at = await open(`/pay/${CODE}#mine=${ID}.${KEY}`, says);
  await sees(() => expect(at.querySelector('.gp-pays')?.textContent).toContain('Check in progress. Nothing is charged before it’s done'));
  expect(at.textContent).not.toContain('Charged automatically');
  says.purchase = purchase({ next, payments: [payment({ state: 'planned', why: null, transaction: null })] });
  await sees(() => expect(at.querySelector('.gp-pays')?.textContent).toContain('Charged automatically'));
});
// Catches: somebody who signed, waited, and finds the form again without a word of what became of it.
test('a purchase that waited and got a no later says why, and can be made again', async () => {
  const waits = purchase({ ...once, state: 'paused', payments: [payment({ state: 'held', why: 'paused', transaction: null })] }),
    says = { page: page({ kind: 'once', every: null, group: null }), purchase: waits },
    at = await open(`/pay/${CODE}#mine=${ID}.${KEY}`, says);
  await sees(() => expect(at.querySelector('.gp-act h2')?.textContent).toBe('Paused'));
  const refused = 'There isn’t enough in your wallet for this. Nothing was sent.';
  says.purchase = purchase({ ...once, state: 'to_sign', refused, payments: [payment({ state: 'to_sign', transaction: null })] });
  await sees(() => expect(at.querySelector('.warn')?.textContent).toBe(refused));
  expect(at.querySelector('.gp-act')?.textContent).not.toContain('Paused');
});
test('a sale at a till names the shop, who that is, and until when', async () => {
  const at = await open(`/pay/${CODE}`, { page: page({ kind: 'sale', every: null, group: null, shop: 'Corner Café', dueAt: AT }) });
  await sees(() => expect(at.querySelector('.gp-who b')?.textContent).toBe('Corner Café'));
  expect(at.querySelector('.gp-who small')?.textContent).toMatch(/^@\w+, seller since/);
  expect(at.textContent).toContain('Pay by');
});

// Catches: a code that lets somebody in, left in the address, asked with twice, or told as if it had worked when nobody said yes.
test('whoever said yes in Discord comes back once, and is led to the group and to what they pay for', async () => {
  const arrived = { says: 'You are in “The room”.', link: 'https://discord.test/channels/1', code: CODE, group: null };
  const at = await open('/pay/discord?code=once&state=word', { page: null, arrived });
  expect(at.textContent).toContain(arrived.says);
  expect(asked.map((a) => [a.path.replace(/^.*\/v1/, '/v1'), JSON.parse(a.body)])).toEqual([
    ['/v1/open/arrive', { chat: 'discord', code: 'once', state: 'word' }],
  ]);
  expect(location.pathname + location.search).toBe('/pay/discord');
  expect([...at.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([arrived.link, `/pay/${CODE}`]);
});
test('whoever said no in Discord is told that nothing has changed', async () => {
  const at = await open('/pay/discord?error=access_denied&state=word', { page: null });
  expect(at.textContent).toContain('Discord access wasn’t granted, so nothing has changed.');
  expect(asked).toEqual([]);
});
// Catches: what a leader brings from Discord, dropped by the app, which keeps only the path when it opens.
test('a leader who let the bot in goes on to their room, with what Discord gave them in its path', async () => {
  const replace = vi.spyOn(location, 'replace').mockImplementation(() => undefined);
  await open('/pay/discord/group?code=on%2Fce&state=wo-rd&guild_id=1', { page: null });
  expect(replace.mock.calls).toEqual([['/my/get-paid/discord-on%2Fce.wo-rd']]);
  expect(asked).toEqual([]);
  replace.mockRestore();
});

/** What an address of theirs has, as the service says it. */
const there = (wallet: string, more: Partial<NonNullable<Purchase['address']>> = {}): Purchase['address'] => ({
  wallet: wallet.toLowerCase(),
  has: '0',
  misses: '50',
  until: AT,
  rest: '0',
  sent: [],
  ...more,
});
const waits = (wallet: string, more: Partial<NonNullable<Purchase['address']>> = {}): Purchase =>
  purchase({
    kind: 'once',
    every: null,
    seat: null,
    state: 'to_fund',
    paidUntil: null,
    payments: [payment({ state: 'held', why: 'funds' })],
    address: there(wallet, more),
  });
const oneTime = (more: Partial<Page> = {}): Page => page({ kind: 'once', every: null, months: 1, group: null, ...more });

// Catches: an address on the screen whose key somebody else has. Whoever made the link could take out what is sent there.
test('the address is shown only where it was made, and one that came by a link says to send it from there', async () => {
  // They have tried it with a wallet made here before. That one has nothing to do with this.
  await openMade();
  const { address } = await openAddress(CODE);
  rememberBought(CODE, { id: ID, key: KEY });
  const at = await open(`/pay/${CODE}`, { page: oneTime(), purchase: waits(address, { has: '42', misses: '8' }) });
  await sees(() => expect(at.textContent).toContain(address.toLowerCase()));
  expect(at.textContent).toContain('$8 still needed');
  // What an exchange asks for next to it, and the sum is what is missing, not the price.
  expect(at.querySelector('.gp-address dl')?.textContent).toContain('Amount8 USDC');
  await act(async () => root?.unmount());

  const link = privateLink(CODE, { id: ID, key: KEY }, addressKeys(CODE)[0]?.key);
  // Another browser: it knows nothing of any of this.
  localStorage.clear();
  localStorage.setItem('if.getpaid.addresses', '[]');
  const there = await open(new URL(link).pathname + new URL(link).hash, { page: oneTime(), purchase: waits(address) });
  await sees(() => expect(there.textContent).toContain('started in another browser'));
  expect(there.textContent).not.toContain(address.toLowerCase());
  expect(location.hash).toBe('');
  // What is bought next by this link gets an address that nobody else has the key of.
  expect((await openAddress(CODE)).address).not.toBe(address);
  expect(addressKeys(CODE)).toHaveLength(2);
});

// Catches: the last key to somebody's money written over by the next one.
test('no address takes the place of another', async () => {
  const [one, other] = [await openAddress(CODE), await openAddress(CODE)];
  expect(other.address).toBe(one.address);
  keepAddress({ code: CODE, key: `0x${'2'.repeat(64)}`, here: false });
  expect((await openAddress(CODE)).address).toBe(one.address);
  expect(addressKeys(CODE)).toHaveLength(2);
});

// Catches: what is left sent anywhere but to where they said, or a yes of the wallet to something they didn't read.
test('what is left goes where they say, and nothing else is signed', async () => {
  const { address } = await openAddress(CODE);
  rememberBought(CODE, { id: ID, key: KEY });
  const mine = `0x${'cd'.repeat(20)}`;
  const calls: { path: string; body: string }[] = [];
  const now = waits(address, { has: '58.5', misses: '0', until: null, rest: '8.5' });
  const over = { ...now, state: 'over' as const };
  let to = `0x${'ee'.repeat(20)}`;
  const at = await open(`/pay/${CODE}`, { page: oneTime(), purchase: over });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, { body = '{}' }: { body?: string }) => {
      calls.push({ path, body });
      if (path.endsWith('/rest')) {
        const [first] = await toSign(address);
        const { id } = JSON.parse(body);
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`get-paid:number:${id}`));
        const nonce = `0x${Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')}`;
        const data = first!.sign.typedData;
        const message = {
          ...data.message,
          to,
          value: '8500000',
          validAfter: '0',
          validBefore: String(Math.floor(Date.now() / 1000) + 86_000),
          nonce,
        };
        return new Response(JSON.stringify({ toSign: [{ id, typedData: { ...data, message } }] }));
      }
      return new Response(JSON.stringify(path.includes('/pages/') ? oneTime() : over));
    }),
  );
  const input = () => at.querySelector<HTMLInputElement>('input[aria-label="Withdrawal address"]');
  await sees(() => expect(input()).not.toBeNull());
  const send = async () => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input(), mine);
      input()?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await sees(() => expect(button(at, 'Withdraw $8.50')?.disabled).toBe(false));
    await act(async () => button(at, 'Withdraw $8.50')?.click());
  };
  await send();
  await sees(() => expect(at.textContent).toContain('pays someone else'));
  expect(calls.some((c) => c.path.endsWith('/rest/sign'))).toBe(false);
  to = mine;
  await send();
  await sees(() => expect(calls.some((c) => c.path.endsWith('/rest/sign'))).toBe(true));
  const key = addressKeys(CODE)[0]?.key ?? '';
  for (const c of calls) expect(`${c.path} ${c.body}`).not.toContain(key.slice(2));
});

// Catches: "it has arrived" to somebody in their free days, who then never sends it and is put out.
test('in free days nothing has arrived yet, and the address stands there with the sum and the day', async () => {
  const { address } = await openAddress(CODE);
  rememberBought(CODE, { id: ID, key: KEY });
  const free = purchase({
    every: 'month',
    freeDays: 7,
    next: { at: '2027-01-07T05:00:00.000Z', amount: '50', soon: false },
    payments: [payment({ state: 'planned' })],
    address: there(address, { until: null }),
  });
  const at = await open(`/pay/${CODE}`, { page: page({ every: 'month', freeDays: 7 }), purchase: free });
  await sees(() => expect(at.textContent).toContain('Send $50 by 7 Jan'));
  expect(at.textContent).toContain(address.toLowerCase());
  expect(at.textContent).not.toContain('Received');
});

// Catches: whoever began from an exchange once can pay by this link in no other way any more.
test('after one from an exchange that came to nothing, they choose anew how they pay, and what is left stays theirs to send on', async () => {
  const { address } = await openAddress(CODE);
  rememberBought(CODE, { id: ID, key: KEY });
  const over = { ...waits(address, { has: '20', misses: '0', until: null, rest: '20' }), state: 'over' as const, can: [] };
  const at = await open(`/pay/${CODE}`, { page: oneTime(), purchase: over });
  const chooses = () => sees(() => expect(at.textContent).toContain('Bought this on another device?'));
  await chooses();
  await press(at, 'Pay from an exchange');
  await sees(() => expect(button(at, 'Show address')).toBeDefined());
  await act(async () => at.querySelector<HTMLButtonElement>('.gp-payer')?.click());
  await chooses();
  expect(button(at, 'Pay with your INTAFACED account')).toBeDefined();
  expect(button(at, 'Withdraw $20')).toBeDefined();
});

// Catches: a payer with real money who is sent to an account that can't pay there.
test('with real dollars nobody is sent to their INTAFACED account to pay', async () => {
  const at = await open(`/pay/${CODE}#to=${WALLET.toLowerCase()}`, {
    page: oneTime({ network: { ...page().network, name: 'Base', chainId: 8453 } }),
  });
  await sees(() => expect(at.textContent).toContain('Bought this on another device?'));
  expect(button(at, 'Pay with your INTAFACED account')).toBeUndefined();
});
