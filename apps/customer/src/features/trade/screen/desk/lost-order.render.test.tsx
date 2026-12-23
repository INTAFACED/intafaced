// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DeskMarket } from './market';
import { TestSessionProvider } from '../../../session';
import { setDefaultPoller } from '../../../../data/poll';
import { placeBody, type Draft } from '../../trade-api';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = 'trade-pending:TEST-user';
const unsure = { ok: false, reason: 'uncertain', message: 'TEST no answer' };

const { api, place, reconcile, rest, numbers } = vi.hoisted(() => {
  const place = vi.fn();
  const reconcile = vi.fn();
  const numbers: { now: object } = { now: {} };
  const preview = async (asked: object) => ({
    ok: true,
    data: {
      ...asked,
      holdAsset: 'USDT',
      holdAmount: '60',
      protectionPrice: null,
      estimatedFee: '0.06',
      feeAsset: 'USDT',
      feeBps: 10,
      feeRole: 'taker',
      orderable: true,
      refusals: [],
      ...numbers.now,
    },
  });
  const down = async () => ({ ok: false, reason: 'unreachable', status: 503, code: 'TEST.down', message: 'TEST down' });
  const own: Record<string, unknown> = { place, reconcile, preview };
  return {
    api: new Proxy(own, { get: (_, name) => (String(name) in own ? own[String(name)] : down) }),
    place,
    reconcile,
    rest: vi.fn(),
    numbers,
  };
});
const loading = { status: 'loading' } as const;
vi.mock('./data', async (original) => ({
  ...(await original<typeof import('./data')>()),
  useDeskApi: () => api,
  useOpenOrders: () => ({ status: 'ready', data: [], asOf: 0 }),
  useClosedOrders: () => loading,
  useMyFees: () => loading,
  useFeeToken: () => loading,
  useRefreshPrivate: () => () => undefined,
}));
const { OrderPanel } = await import('./OrderForm');

const MARKET: DeskMarket = {
  symbol: 'BTC/USDT',
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.01',
  lotSize: '0.001',
  minAmount: '0.001',
  minCost: '5',
  open: true,
  state: 'OPEN',
};
const session = { userId: 'TEST-user', api: { rest, call: () => new Promise(() => undefined) } };
const purse = { free: '1000', used: '0', total: '1000' };

let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  setDefaultPoller(null);
  sessionStorage.clear();
  localStorage.clear();
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: async (_name: string, _options: unknown, run: (lock: object) => unknown) => run({}) },
  });
  numbers.now = {};
  place.mockReset().mockResolvedValue(unsure);
  reconcile.mockReset().mockResolvedValue(unsure);
  rest.mockReset().mockImplementation(() => new Promise(() => undefined));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={session}>
        <OrderPanel
          market={MARKET}
          reference={{ bestBid: '59999', bestAsk: '60001' }}
          referenceFresh
          balances={{ status: 'ready', data: { USDT: purse, BTC: purse }, asOf: 0 }}
          suggestion={{ price: '60000', amount: '0.001', nonce: 1 }}
          focusSide={null}
          onPlaced={() => undefined}
        />
      </TestSessionProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  setDefaultPoller(null);
  host.remove();
  localStorage.clear();
});

const button = (name: string) => [...document.body.querySelectorAll('button')].find((one) => one.textContent === name)!;
const press = (name: string) => act(async () => button(name).click());
const resent = () =>
  rest.mock.calls.filter(([path, , init]) => path === '/orders' && init?.method === 'POST').map(([, , init]) => init.body);
const answer = (value: unknown) =>
  rest.mockImplementation((path: string) => (path === '/orders' ? Promise.resolve(value) : new Promise(() => undefined)));
const ticketOpens = () => vi.waitFor(() => expect(button('Buy BTC').disabled).toBe(false), { timeout: 10_000 });
const expectHeld = () => {
  expect(localStorage.getItem(KEY)).not.toBeNull();
  expect(button('Buy BTC').disabled).toBe(true);
};
/** Places one order whose answer is lost, and gives back the order as it was sent. */
async function placeAndLose(): Promise<Draft> {
  await ticketOpens();
  await press('Buy BTC');
  await press('Confirm buy');
  expect(place).toHaveBeenCalledTimes(1);
  const sent = place.mock.calls[0]![0];
  expect(sent).toMatchObject({ symbol: 'BTC/USDT', side: 'buy', type: 'limit', amount: '0.001', price: '60000' });
  await vi.waitFor(() => expect(reconcile).toHaveBeenLastCalledWith(sent.clientOrderId, 'BTC/USDT'), { timeout: 10_000 });
  expectHeld();
  return sent;
}
const found = (sent: Draft) => ({
  symbol: sent.symbol,
  clientOrderId: sent.clientOrderId,
  status: 'open',
  recoveryRequired: false,
  filled: '0',
  amount: sent.amount,
});

// Catches: an order whose answer was lost being sent a second time by the look-up, or a new order let through beside it.
it('an order whose answer was lost is looked up, never sent again, and holds the ticket until it is found', async () => {
  const sent = await placeAndLose();
  await press('Check order');
  expectHeld();

  reconcile.mockResolvedValue({ ok: true, data: found(sent) });
  await press('Check order');
  expect(host.textContent).toContain('Checked: your order is');
  expect(localStorage.getItem(KEY)).toBeNull();
  await ticketOpens();
  expect(place).toHaveBeenCalledTimes(1);
  expect(resent()).toEqual([]);
});

// Catches: the same order sent again under a new number, so the exchange places it twice; or the ticket let go while nobody knows whether it went through.
it('sending it again sends the same order under the same number, and the ticket stays held while the answer is unsure', async () => {
  const sent = await placeAndLose();
  for (const lost of [
    unsure,
    { ok: true, data: { ...found(sent), clientOrderId: 'somebody-else' } },
    { ok: true, data: { ...found(sent), recoveryRequired: true } },
  ]) {
    answer(lost);
    await press('Send the same order again');
    expectHeld();
  }
  answer({ ok: true, data: found(sent) });
  await press('Send the same order again');
  expect(host.textContent).toContain('Done: your order is');
  expect(localStorage.getItem(KEY)).toBeNull();
  expect(place).toHaveBeenCalledTimes(1);
  expect(resent()).toEqual(Array.from({ length: 4 }, () => placeBody(sent)));
});

// Catches: an order placed at a fee or hold the person never saw, because the numbers moved between the review and Confirm and the ticket sent it anyway.
it('numbers that changed at Confirm are shown and send nothing; only a second Confirm places, on the new numbers', async () => {
  const dearer = (shown: object) => ({ ...shown, feeBps: 20, estimatedFee: '0.12' });
  place.mockImplementationOnce(async (_order: object, shown: object) => ({ ok: false, reason: 'changed', preview: dearer(shown) }));
  await ticketOpens();
  await press('Buy BTC');
  const review = () => document.body.querySelector('[role="alertdialog"]')!.textContent;
  expect(review()).toContain('0.10%');
  await press('Confirm buy');
  expect(review()).toContain('0.20%');
  expect(review()).toContain('Check the new numbers, then confirm again.');
  expect(place).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem(KEY)).toBeNull();
  await press('Confirm buy');
  expect(place).toHaveBeenCalledTimes(2);
  const [order, shown] = place.mock.calls[0]!;
  expect(place.mock.calls[1]!.slice(0, 2)).toEqual([order, dearer(shown)]);
});

// Catches: Confirm pressed twice sending two orders; a second order while the first is still unanswered; or a refused order that locks the ticket, so the person can't order at all.
it('Confirm pressed twice sends one order, and a refusal opens the ticket again', async () => {
  let refuse!: (answer: object) => void;
  place.mockImplementationOnce(() => new Promise((resolve) => (refuse = resolve)));
  await ticketOpens();
  await press('Buy BTC');
  const confirm = button('Confirm buy');
  await act(async () => (confirm.click(), confirm.click()));
  expect(place).toHaveBeenCalledTimes(1);
  expectHeld();
  await act(async () => refuse({ ok: false, reason: 'error', status: 400, code: 'TEST.refused', message: 'TEST refused' }));
  expect(place).toHaveBeenCalledTimes(1);
  expect(localStorage.getItem(KEY)).toBeNull();
  await ticketOpens();
});

// Catches: a fee, a hold or a price protection that the person is charged by but that the review leaves out; or one order under two numbers because it was looked at twice.
it('the review shows the hold, the fee and the price protection, and the same order keeps its number', async () => {
  numbers.now = { holdAmount: '61.5', estimatedFee: '0.0615', protectionPrice: '61500' };
  await ticketOpens();
  await press('Buy BTC');
  const review = () => document.body.querySelector('[role="alertdialog"]')!;
  const number = () => review().querySelector('[data-testid="client-order-id"]')!.textContent;
  for (const shown of ['61.5 USDT', '0.0615 USDT', '61,500']) expect(review().textContent).toContain(shown);
  const first = number();
  await press('Cancel');
  expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
  await press('Buy BTC');
  expect(number()).toBe(first);
  expect(place).not.toHaveBeenCalled();
});

// Catches: an order that would hold more than the person has reaching Confirm.
it('an order that holds more than the balance never reaches Confirm', async () => {
  numbers.now = { holdAmount: '1000.01' };
  await vi.waitFor(() => expect(host.textContent).toMatch(/not enough/i), { timeout: 10_000 });
  await press('Buy BTC');
  expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
  expect(place).not.toHaveBeenCalled();
});

// Catches: a post-only, immediate-or-cancel or fill-or-kill order that ended with nothing traded called done, or sent as a plain order that rests; the server's status is text and no type ties it to the words.
it.each([
  ['Post only', { timeInForce: 'PO', postOnly: true }, 'rejected', 'Post-only order not placed'],
  ['Immediate or cancel', { timeInForce: 'IOC', postOnly: false }, 'canceled', 'Nothing filled'],
  ['Fill or kill', { timeInForce: 'FOK', postOnly: false }, 'rejected', 'Fill-or-kill order not placed'],
] as const)('%s: the order says so, and one that traded nothing is never called done', async (choice, terms, status, title) => {
  place.mockImplementationOnce(async (order: Draft) => ({ ok: true, data: { ...found(order), status, remaining: order.amount } }));
  const picks = (role: string, text: string) =>
    act(async () => [...host.querySelectorAll<HTMLElement>(`[role="${role}"]`)].find((one) => one.textContent === text)!.click());
  await picks('combobox', 'Good till cancelled');
  await picks('option', choice);
  await ticketOpens();
  await press('Buy BTC');
  expect(document.body.querySelector('[role="alertdialog"]')!.textContent).toContain(choice);
  await press('Confirm buy');
  expect(place).toHaveBeenCalledTimes(1);
  expect(place.mock.calls[0]![0]).toMatchObject({ ...terms, stpMode: 'cancel_maker' });
  expect(host.textContent).toContain(title);
  expect(host.textContent).toMatch(/nothing was traded/i);
  expect(host.textContent).not.toContain('Your buy order is');
  expect(localStorage.getItem(KEY)).toBeNull();
});
