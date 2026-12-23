// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ZodType } from 'zod';
import type { Order } from '../../trade-api';
import { setDefaultPoller } from '../../../../data/poll';
import { TestSessionProvider } from '../../../session';
import { CancelAll } from './CancelAll';
import { CancelMany } from './CancelMany';
import { EditOrder } from './EditOrder';
import type { DeskMarket } from './market';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MARKET: DeskMarket = {
  symbol: 'BTC/USDT',
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.01',
  lotSize: '0.0001',
  minAmount: '0.0001',
  minCost: '5',
  open: true,
  state: 'OPEN',
};
const order = (id: string, patch: Partial<Order> = {}): Order => ({
  id,
  clientOrderId: `TEST-${id}`,
  timestamp: 1,
  datetime: '2026-12-22T00:00:00.000Z',
  lastTradeTimestamp: null,
  symbol: 'BTC/USDT',
  type: 'limit',
  side: 'buy',
  timeInForce: 'GTC',
  postOnly: false,
  reduceOnly: false,
  price: '64000',
  stopPrice: null,
  average: null,
  amount: '0.0002',
  filled: '0',
  remaining: '0.0002',
  cost: null,
  status: 'open',
  fee: null,
  trades: [],
  recoveryRequired: false,
  recoveryReason: null,
  reconciliationKey: null,
  ...patch,
});

type Body = Record<string, string>;
type Init = { method?: string; query?: object; body?: Body };
const NO_ANSWER = { ok: false, reason: 'uncertain', message: 'TEST no answer' };
const REFUSED = { ok: false, reason: 'error', status: 503, code: 'TEST.refused', message: 'TEST refused' };
/** What the TEST exchange answers to each call: a failure as it is, anything else through the app's own schema. */
let answers: Record<string, (body: Body) => object>;
let calls: Array<{ call: string; query?: object; body?: Body }>;
const rest = async (path: string, schema: ZodType, { method = 'GET', query, body }: Init = {}) => {
  const call = `${method} ${path}`;
  if (method !== 'GET' && path !== '/orders/preview') calls.push({ call, ...(query && { query }), ...(body && { body }) });
  const answer = answers[call]?.(body ?? {}) ?? REFUSED;
  return 'ok' in answer ? answer : { ok: true, data: schema.parse(answer) };
};
const session = { userId: 'TEST-user', api: { rest } };

let host: HTMLDivElement;
let root: Root;
const show = (what: ReactNode) => act(async () => root.render(<TestSessionProvider value={session}>{what}</TestSessionProvider>));
const button = (name: string) => [...document.body.querySelectorAll('button')].find((one) => one.textContent === name);
const press = (name: string) => act(async () => button(name)!.click());
const type = (label: string, value: string) =>
  act(async () => {
    const input = document.body.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const text = () => document.body.textContent;

beforeEach(() => {
  setDefaultPoller(null);
  calls = [];
  answers = {
    'GET /orders/order-1': () => order('order-1'),
    'POST /orders/preview': ({ symbol, side, type: kind, amount, price, timeInForce }) => ({
      symbol,
      side,
      type: kind,
      amount,
      price,
      timeInForce,
      holdAsset: 'USDT',
      holdAmount: '12.8',
      protectionPrice: null,
      estimatedFee: '0.01',
      feeAsset: 'USDT',
      feeBps: 10,
      feeRole: 'maker',
      orderable: true,
      refusals: [],
    }),
  };
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  setDefaultPoller(null);
  host.remove();
});

const edit = () => show(<EditOrder order={order('order-1')} market={MARKET} onDone={() => undefined} onClose={() => undefined} />);

describe('changing an open order', () => {
  const REPLACE = 'POST /orders/order-1/replace';
  const replaced = (body: Body, patch: object = {}, fresh: Partial<Order> = {}) => ({
    accepted: true,
    idempotent: false,
    code: 'TEST.replaced',
    reasonCode: null,
    reconciliationRequired: false,
    path: 'CANCEL_REPLACE',
    originalOrderId: 'order-1',
    originalState: 'canceled',
    replacementOrderId: 'order-2',
    replacementState: 'open',
    original: order('order-1', { status: 'canceled' }),
    replacement: order('order-2', { clientOrderId: body.clientOrderId!, price: body.price!, ...fresh }),
    ...patch,
  });
  const review = async () => {
    await edit();
    await type('Price', '63990');
    await press('Review replacement');
    expect(calls).toEqual([]);
  };

  // Catches: a new price sent before it was reviewed, or sent twice by a double press.
  it('a new price is reviewed first, and then replaces the order once', async () => {
    answers[REPLACE] = (body) => replaced(body);
    await review();
    expect(text()).toContain('64,000.00 → 63,990.00');
    await act(async () => {
      const confirm = button('Replace order')!;
      confirm.click();
      confirm.click();
    });
    expect(calls).toEqual([
      { call: REPLACE, body: expect.objectContaining({ symbol: 'BTC/USDT', side: 'buy', price: '63990', amount: '0.0002' }) },
    ]);
    expect(text()).toContain('Replaced. Your new order is 0.0002 BTC at 63,990.00 USDT.');
  });

  // Catches: a plain refusal, or a second "Replace order", while the old order may be gone or the new one may be live.
  it.each<[string, (body: Body) => object]>([
    ['no answer', () => NO_ANSWER],
    ['a refusal', () => REFUSED],
    ['an answer about another order', (body) => replaced(body, { originalOrderId: 'order-9' })],
    ['a replacement that is still recovering', (body) => replaced(body, { reconciliationRequired: true })],
  ])('after %s it says the old order may be gone, and cannot be sent again', async (_, answer) => {
    answers[REPLACE] = answer;
    await review();
    await press('Replace order');
    expect(text()).toContain('Your old order may already be cancelled.');
    expect(button('Replace order')).toBeUndefined();
    expect(button('Review replacement')).toBeUndefined();
    expect(calls).toHaveLength(1);
  });

  // Catches: "Replaced" over an order that was cancelled for a new one the exchange then refused.
  it('a new order that is refused is never called replaced', async () => {
    answers[REPLACE] = (body) => replaced(body, { replacementState: 'rejected' }, { status: 'rejected' });
    await review();
    await press('Replace order');
    expect(text()).toContain('The old order was cancelled, but the new order was refused.');
    expect(text()).not.toContain('Replaced.');
  });

  // Catches: an amount raised without the review a larger order needs, or an unconfirmed change offered a second time.
  it('the amount can only go down, and a change without an answer is not offered again', async () => {
    await edit();
    await type('Amount left', '0.0005');
    expect(text()).toContain('You can only lower the amount here.');
    await press('Change amount');
    expect(calls).toEqual([]);

    answers['PATCH /orders/order-1'] = () => NO_ANSWER;
    await type('Amount left', '0.0001');
    await press('Change amount');
    expect(calls).toEqual([{ call: 'PATCH /orders/order-1', body: { qty: '0.0001' } }]);
    expect(text()).toContain('We couldn’t confirm the change.');
    expect(button('Change amount')).toBeUndefined();
  });
});

describe('cancelling several orders', () => {
  const gone = (id: string) => order(id, { status: 'canceled' });
  const open = [order('order-1'), order('order-2'), order('order-3', { symbol: 'ETH/USDT' })];
  const CANCEL = 'DELETE /orders';

  // Catches: orders of another market cancelled too, or "Cancelled" over an order that is still open.
  it.each<[string, object, string]>([
    ['every order cancelled', [gone('order-1'), gone('order-2')], 'Cancelled 2 orders.'],
    ['one still open', [gone('order-1'), order('order-2')], 'Cancelled 1 order. 1 may still be open.'],
    ['no answer', NO_ANSWER, 'We couldn’t confirm which orders were cancelled.'],
  ])('cancel all asks first, cancels one market once, and says what is known: %s', async (_, answer, says) => {
    answers[CANCEL] = () => answer;
    await show(<CancelAll symbol="BTC/USDT" orders={open} onDone={() => undefined} />);
    await press('Cancel all (2)');
    expect(calls).toEqual([]);
    await press('Cancel all orders');
    expect(calls).toEqual([{ call: CANCEL, query: { symbol: 'BTC/USDT' } }]);
    expect(text()).toContain(says);
    expect(button('Cancel all orders')).toBeUndefined();
  });

  // Catches: a ticked order that was not cancelled counted as cancelled, or an answer about other orders believed.
  it('ticked orders go in one batch, and each one is answered for itself', async () => {
    let done: readonly string[] = [];
    const many = () =>
      show(<CancelMany key={calls.length} orders={open} selected={new Set(['order-1', 'order-2'])} onDone={(ids) => (done = ids)} />);
    const row = (index: number, orderId: string, rest: object) => ({ index, orderId, ...rest });
    const first = row(0, 'order-1', { status: 'success', order: gone('order-1') });
    const second = row(1, 'order-2', { status: 'refused', error: { code: 'trade.order_not_open' } });
    const batch = { call: 'POST /orders/batch-cancel', body: { ids: ['order-1', 'order-2'] } };

    answers[batch.call] = () => ({ atomic: false, results: [first, second] });
    await many();
    await press('Cancel orders…');
    expect(calls).toEqual([]);
    await press('Cancel orders');
    expect(calls).toEqual([batch]);
    expect(text()).toContain('1 of 2 cancelled.');
    expect(text()).toContain('Not cancelled: ');
    expect(done).toEqual(['order-1']);

    answers[batch.call] = () => ({ atomic: false, results: [first, row(1, 'order-9', { status: 'success', order: gone('order-9') })] });
    await many();
    await press('Cancel orders…');
    await press('Cancel orders');
    expect(text()).toContain('We couldn’t confirm which orders were cancelled.');
    expect(done).toEqual([]);
  });

  // Catches: "every spot order" also cancelling futures and options orders.
  it('with nothing ticked it cancels spot orders only', async () => {
    answers[CANCEL] = () => open.map((one) => gone(one.id));
    await show(<CancelMany orders={open} selected={new Set()} onDone={() => undefined} />);
    await press('Cancel orders…');
    await press('Cancel orders');
    expect(calls).toEqual([{ call: CANCEL, query: { kind: 'spot' } }]);
    expect(text()).toContain('Cancelled 3 orders.');
  });
});
