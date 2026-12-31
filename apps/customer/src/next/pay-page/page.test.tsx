// @vitest-environment happy-dom
import type { Page, Payment, Purchase } from '@intafaced/get-paid-contract';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('../ui/glass/pool', () => ({
  Pool: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pane: ({ children, className }: { children: ReactNode; className?: string }) => <section className={className}>{children}</section>,
}));
import { boughtHere, browserKey } from './calls';
import { PayPage } from './page';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const CODE = 'abcdefghijkl',
  ID = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11',
  KEY = 'k'.repeat(43),
  AT = '2026-12-31T05:00:00.000Z',
  WALLET = `0x${'ab'.repeat(20)}`;
const leader = { handle: 'maya', since: AT, wallet: WALLET, record: null };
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
  shut: null,
  network: { name: 'Base Sepolia', chainId: 84532, token: WALLET, coin: 'USDC' },
  practice: true,
  ...more,
});
const payment = (more: Partial<Payment> = {}): Payment => ({
  id: ID,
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
  can: ['stop'],
  createdAt: AT,
  ...more,
});

let root: Root | null = null;
const asked: { path: string; key: string | null }[] = [];
/** Opens the page at this address, with a service that says this. Null: it can't be reached. */
async function open(address: string, says: { page: Page | null | 404; purchase?: Purchase }): Promise<HTMLElement> {
  history.replaceState(null, '', address);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, { headers }: { headers: Record<string, string> }) => {
      asked.push({ path, key: headers['x-get-paid-key'] ?? null });
      const of = path.includes('/buys/') ? (says.purchase ?? 404) : says.page;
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
  await act(async () => {
    await vi.waitFor(() => expect(at.textContent).not.toContain('Opening'));
  });
  return at;
}
const button = (at: HTMLElement, words: string) => [...at.querySelectorAll('button')].find((b) => b.textContent === words);

beforeEach(() => {
  localStorage.clear();
  asked.length = 0;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

test.each([
  ['a wrong link', '/pay/abcdefghijkx', 404 as const, 'This link leads nowhere'],
  ['no code at all', '/pay/x', 404 as const, 'This link leads nowhere'],
  ['one that has ended', `/pay/${CODE}`, page({ shut: 'ended' }), 'This has ended'],
  ['one that takes nobody new', `/pay/${CODE}`, page({ shut: 'closed' }), 'Nobody new is taken right now'],
  ['an invoice that is paid', `/pay/${CODE}`, page({ kind: 'invoice', every: null, group: null, shut: 'paid' }), 'This is paid'],
  [
    'one that is too late',
    `/pay/${CODE}`,
    page({ kind: 'invoice', every: null, group: null, shut: 'overdue' }),
    'The time to pay this has passed',
  ],
  ['a service that sends nothing', `/pay/${CODE}`, page({ shut: 'service' }), 'Payments can’t go out right now'],
  ['a service that is off', `/pay/${CODE}`, null, 'We can’t open this right now'],
])('%s says so, offers nothing to pay, and says which money this is', async (_, address, says, title) => {
  const at = await open(address, { page: says });
  expect([...at.querySelectorAll('h1, h2')].map((h) => h.textContent)).toContain(title);
  expect(at.querySelectorAll('button')).toHaveLength(0);
  expect(at.textContent).toContain('Test money. No real dollars move.');
});

test('before anybody signs it says how long the first one lasts, and the most a signature allows', async () => {
  const at = await open(`/pay/${CODE}`, { page: page() });
  expect(at.querySelector('.gp-price')?.textContent).toBe('$50a minute, the first lasts 3 minutes');
  expect(at.querySelector('.gp-steps')?.textContent).toContain('At most $150 over 3 payments can be taken by it');
  expect(at.textContent).toContain('Test money. No real dollars move.');
});

test('the private link opens the purchase in a browser that never saw it, with Stop, and leaves the address at once', async () => {
  const own = browserKey();
  const at = await open(`/pay/${CODE}?a=1#mine=${ID}.${KEY}`, { page: page(), purchase: purchase() });
  await act(async () => void (await vi.waitFor(() => expect(button(at, 'Stop')).toBeDefined())));
  expect(location.pathname + location.search + location.hash).toBe(`/pay/${CODE}?a=1`);
  expect(boughtHere(CODE)).toEqual({ id: ID, key: KEY });
  expect(browserKey()).toBe(own);
  expect(asked.filter((a) => a.path.includes('/buys/')).every((a) => a.key === KEY)).toBe(true);
  await act(async () => root?.unmount());
  const again = await open(`/pay/${CODE}`, { page: page(), purchase: purchase() });
  await act(async () => void (await vi.waitFor(() => expect(button(again, 'Stop')).toBeDefined())));
});

test('a link with something else behind the # opens the page of the seller', async () => {
  const at = await open(`/pay/${CODE}#mine=${ID}.short`, { page: page() });
  expect([boughtHere(CODE), button(at, 'Stop')]).toEqual([null, undefined]);
});

test('money that the network could still take back isn’t green yet', async () => {
  const is = (at: HTMLElement) => [...at.querySelectorAll('.gp-steps li')].find((l) => l.textContent?.startsWith('$50 goes to'));
  const link = `/pay/${CODE}#mine=${ID}.${KEY}`;
  const at = await open(link, { page: page(), purchase: purchase() });
  await act(async () => void (await vi.waitFor(() => expect(is(at)?.getAttribute('data-is')).toBe('soon'))));
  await act(async () => root?.unmount());
  const later = await open(link, { page: page(), purchase: purchase({ payments: [payment({ state: 'paid', final: true })] }) });
  await act(async () => void (await vi.waitFor(() => expect(is(later)?.getAttribute('data-is')).toBe('done'))));
});

test('after a stop it shows what was paid, what is taken back in one line, and nothing that nobody signed', async () => {
  const more = (n: number, state: Payment['state']) => payment({ id: ID.replace('6f', `0${n}`), n, state });
  const at = await open(`/pay/${CODE}#mine=${ID}.${KEY}`, {
    page: page(),
    purchase: purchase({ state: 'ends', can: [], payments: [payment(), more(2, 'stopping'), more(3, 'stopping'), more(4, 'to_sign')] }),
  });
  await act(async () => void (await vi.waitFor(() => expect(at.querySelectorAll('.gp-pays li')).toHaveLength(2))));
  expect(at.querySelector('.gp-pays')?.textContent).toContain('2 moreBeing taken back$100');
  expect(at.querySelectorAll('.gp-steps li')).toHaveLength(3);
});
