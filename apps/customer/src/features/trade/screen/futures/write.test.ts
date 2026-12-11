import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Position } from '@intafaced/exchange-contract/schemas';
import type { ApiResult } from '../../../../shared/api';
import { pendingKey, readPending, type Pending } from '../buy/write-lock';
import type {
  ConditionalOrder,
  FuturesApi,
  FuturesOrder,
  FuturesSplit,
  OpenInput,
  PlaceOrderInput,
  Protection,
  ReduceInput,
  Reverse,
  ReverseRequest,
  StopInput,
} from './api';
import { checkPending, intentId, loadIntent, runIntent, type Intent } from './write';

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
}

let storage: ReturnType<typeof memoryStorage>;
beforeEach(() => {
  storage = memoryStorage();
  vi.stubGlobal('localStorage', storage);
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('navigator', {
    locks: { request: async (_name: string, _options: unknown, callback: (lock: unknown) => Promise<void>) => callback({ name: 'lock' }) },
  });
});
afterEach(() => vi.unstubAllGlobals());

const USER = 'u1';
const intentKeyFor = (id: string) => `futures-intent:${USER}:${id}`;

function position(over: Partial<Position> = {}): Position {
  return {
    id: 'pos-1',
    symbol: 'BTC/USDT:USDT',
    timestamp: Date.now(),
    datetime: new Date().toISOString(),
    side: 'long',
    status: 'open',
    closingReason: null,
    contracts: '1',
    contractSize: null,
    entryPrice: '100',
    markPrice: '100',
    notional: '100',
    leverage: '5',
    collateral: '20',
    initialMargin: '20',
    maintenanceMargin: null,
    unrealizedPnl: null,
    realizedPnl: null,
    liquidationPrice: null,
    marginMode: 'isolated',
    percentage: null,
    ...over,
  };
}

const ok = <T>(data: T): ApiResult<T> => ({ ok: true, data });
const failure = (reason: 'uncertain' | 'rejected', code?: string, status?: number) =>
  ({ ok: false, reason, message: 'test', ...(code ? { code } : {}), ...(status ? { status } : {}) }) as ApiResult<never>;

function order(over: Partial<FuturesOrder> = {}): FuturesOrder {
  return {
    orderId: 'ord-1',
    marketId: 'mkt-1',
    side: 'buy',
    type: 'market',
    qty: '1',
    limitPrice: '101',
    markPrice: '100',
    bandLow: '99',
    bandHigh: '101',
    holdAmount: '20',
    filledQty: '1',
    appliedAmount: '20',
    releasedAmount: '0',
    status: 'filled',
    refusalCode: null,
    reduceOnly: false,
    positionId: 'pos-1',
    bankruptcyPrice: null,
    ...over,
  };
}

/** A fake service: every write is a counted spy, answers are queued per call. */
function fakeApi() {
  const api = {
    placeOrder: vi.fn<(input: PlaceOrderInput) => Promise<ApiResult<FuturesOrder>>>(),
    placeSplit: vi.fn<(input: PlaceOrderInput) => Promise<ApiResult<FuturesSplit>>>(),
    setLeverage:
      vi.fn<
        (input: { symbol: string; positionId: string; leverage: string; clientAdjustmentId: string }) => Promise<ApiResult<Position>>
      >(),
    addMargin:
      vi.fn<(input: { symbol: string; positionId: string; amount: string; clientAdjustmentId: string }) => Promise<ApiResult<Position>>>(),
    reduceMargin:
      vi.fn<(input: { symbol: string; positionId: string; amount: string; clientAdjustmentId: string }) => Promise<ApiResult<Position>>>(),
    orders: vi.fn<(scope: 'open' | 'all') => Promise<ApiResult<FuturesOrder[]>>>(),
    ordersOn: vi.fn<(symbol: string) => Promise<ApiResult<FuturesOrder[]>>>(),
    position: vi.fn<(id: string) => Promise<ApiResult<Position>>>(),
    positions: vi.fn<() => Promise<ApiResult<Position[]>>>(),
    setProtection:
      vi.fn<
        (input: {
          positionId: string;
          takeProfit: string | null;
          stopLoss: string | null;
          clientRequestId: string;
        }) => Promise<ApiResult<Protection>>
      >(),
    cancelConditional: vi.fn<(id: string) => Promise<ApiResult<ConditionalOrder>>>(),
    conditionalOrder: vi.fn<(id: string) => Promise<ApiResult<ConditionalOrder>>>(),
    createConditional: vi.fn<(input: StopInput) => Promise<ApiResult<ConditionalOrder>>>(),
    reverse: vi.fn<(input: ReverseRequest) => Promise<ApiResult<Reverse>>>(),
  };
  return { api, typed: api as unknown as FuturesApi };
}

const openInput: OpenInput = { symbol: 'BTC/USDT:USDT', side: 'long', size: '1', leverage: '5', type: 'market', clientOpenId: 'open-abc' };
const openIntent: Intent = { op: 'open', input: openInput };
const closeIntent: Intent = {
  op: 'close',
  positionId: 'pos-1',
  symbol: 'BTC/USDT:USDT',
  side: 'long',
  size: '1.250',
  clientCloseId: 'close-intent-1',
};

function pendingFor(id: string): Pending {
  const note = readPending(USER);
  if (note.state !== 'pending') throw new Error(`expected a device note for ${id}`);
  expect(note.pending.id).toBe(id);
  return note.pending;
}

describe('runIntent: orders through the book', () => {
  it('an open is one market order on the long side, keyed by the open id', async () => {
    const { api, typed } = fakeApi();
    api.placeOrder.mockResolvedValue(ok(order()));
    const outcome = await runIntent(typed, USER, openIntent);
    expect(outcome).toMatchObject({ kind: 'done', order: { orderId: 'ord-1' } });
    expect(api.placeOrder).toHaveBeenCalledTimes(1);
    expect(api.placeOrder.mock.calls[0]![0]).toEqual({
      symbol: 'BTC/USDT:USDT',
      side: 'buy',
      type: 'market',
      amount: '1',
      leverage: '5',
      clientOrderId: 'open-abc',
    });
    expect(readPending(USER)).toEqual({ state: 'none' });
  });

  it('a limit open carries its price; a short sells', async () => {
    const { api, typed } = fakeApi();
    api.placeOrder.mockResolvedValue(ok(order({ status: 'open', filledQty: '0' })));
    const intent: Intent = { op: 'open', input: { ...openInput, side: 'short', type: 'limit', price: '99.5' } };
    const outcome = await runIntent(typed, USER, intent);
    expect(outcome.kind).toBe('done'); // a resting order is a placed order, not a refusal
    expect(api.placeOrder.mock.calls[0]![0]).toMatchObject({ side: 'sell', type: 'limit', price: '99.5' });
  });

  it('an open with a take profit and stop loss sends them with the order (J-derivatives-03 #4)', async () => {
    const { api, typed } = fakeApi();
    api.placeOrder.mockResolvedValue(ok(order()));
    const intent: Intent = { op: 'open', input: { ...openInput, takeProfit: '110', stopLoss: '90' } };
    expect(await runIntent(typed, USER, intent)).toMatchObject({ kind: 'done' });
    expect(api.placeOrder.mock.calls[0]![0]).toMatchObject({ clientOrderId: 'open-abc', takeProfit: '110', stopLoss: '90' });
  });

  it('an order the book rejected with nothing filled is a refusal with its own code', async () => {
    const { api, typed } = fakeApi();
    api.placeOrder.mockResolvedValue(ok(order({ status: 'rejected', filledQty: '0', refusalCode: 'trade.hold_unconfirmed' })));
    const outcome = await runIntent(typed, USER, openIntent);
    expect(outcome).toMatchObject({ kind: 'refused', refusal: { code: 'trade.hold_unconfirmed' } });
    expect(readPending(USER)).toEqual({ state: 'none' });
    expect(storage.data.has(intentKeyFor('open-abc'))).toBe(false);
  });

  it('a close is a reduce-only market order on the other side, then a read of the position', async () => {
    const { api, typed } = fakeApi();
    api.placeOrder.mockResolvedValue(ok(order({ side: 'sell', reduceOnly: true })));
    api.position.mockResolvedValue(ok(position({ contracts: '0.75' })));
    const outcome = await runIntent(typed, USER, closeIntent);
    expect(outcome).toMatchObject({ kind: 'done', position: { contracts: '0.75' }, order: { reduceOnly: true } });
    expect(api.placeOrder.mock.calls[0]![0]).toEqual({
      symbol: 'BTC/USDT:USDT',
      side: 'sell',
      type: 'market',
      amount: '1.250',
      reduceOnly: true,
      clientOrderId: 'close-intent-1',
    });
    expect(api.position).toHaveBeenCalledWith('pos-1');
  });
});

describe('a reduce-only order from the ticket (J-derivatives-03 #8)', () => {
  const reduceInput: ReduceInput = { symbol: 'BTC/USDT:USDT', side: 'sell', size: '0.5', type: 'market', clientOrderId: 'open-red' };
  const reduceIntent: Intent = { op: 'reduce', input: reduceInput };

  it('is one reduce-only order keyed by its own id, with no leverage, tier or take profit', async () => {
    const { api, typed } = fakeApi();
    api.placeOrder.mockResolvedValue(ok(order({ side: 'sell', reduceOnly: true })));
    expect(await runIntent(typed, USER, reduceIntent)).toMatchObject({ kind: 'done', order: { reduceOnly: true } });
    expect(api.placeOrder.mock.calls[0]![0]).toEqual({
      symbol: 'BTC/USDT:USDT',
      side: 'sell',
      type: 'market',
      amount: '0.5',
      reduceOnly: true,
      clientOrderId: 'open-red',
    });
    expect(api.position).not.toHaveBeenCalled();
    expect(intentId(reduceIntent)).toBe('open-red');
  });

  it('a limit carries its price and correction', async () => {
    const { api, typed } = fakeApi();
    api.placeOrder.mockResolvedValue(ok(order({ status: 'open', filledQty: '0', reduceOnly: true })));
    await runIntent(typed, USER, {
      op: 'reduce',
      input: { ...reduceInput, side: 'buy', type: 'limit', price: '99', priceCorrection: 'adjust' },
    });
    expect(api.placeOrder.mock.calls[0]![0]).toMatchObject({
      side: 'buy',
      type: 'limit',
      price: '99',
      priceCorrection: 'adjust',
      reduceOnly: true,
    });
  });

  it('with nothing open on the other side it is refused by name, and the note is cleared', async () => {
    const { api, typed } = fakeApi();
    api.placeOrder.mockResolvedValue(failure('rejected', 'trade.futures_reduce_only_no_position', 409));
    const outcome = await runIntent(typed, USER, reduceIntent);
    expect(outcome).toMatchObject({
      kind: 'refused',
      refusal: { code: 'trade.futures_reduce_only_no_position', title: 'No open position to reduce' },
    });
    expect(readPending(USER)).toEqual({ state: 'none' });
  });

  it('an unknown answer is looked up by its id and nothing is sent again', async () => {
    const { api, typed } = fakeApi();
    api.placeOrder.mockResolvedValue(failure('uncertain', undefined, 504));
    await runIntent(typed, USER, reduceIntent);
    api.orders.mockResolvedValue(ok([order({ orderId: 'ord-7', clientOrderId: 'open-red', reduceOnly: true })]));
    expect(await checkPending(typed, USER, pendingFor('open-red'))).toMatchObject({ kind: 'done', order: { orderId: 'ord-7' } });
    expect(api.placeOrder).toHaveBeenCalledTimes(1);
  });
});

describe('one-tap reverse (J-derivatives-03 #9)', () => {
  const request: ReverseRequest = { positionId: 'pos-1', symbol: 'BTC/USDT:USDT', clientRequestId: 'reverse:abc', confirmTier: 2 };
  const reverse = (status: Reverse['status']): Reverse => ({
    clientRequestId: 'reverse:abc',
    positionId: 'pos-1',
    symbol: 'BTC/USDT:USDT',
    from: 'long',
    to: 'short',
    size: '1',
    leverage: '5',
    status,
    closeClientOrderId: 'rv:c:reverse:abc',
    openClientOrderId: 'rv:o:reverse:abc',
    closeOrderId: 'ord-c',
    openOrderId: status === 'done' ? 'ord-o' : null,
    closedQuantity: status === 'closing' ? null : '1',
    openedQuantity: status === 'done' ? '1' : null,
    newPositionId: status === 'done' ? 'pos-2' : null,
    refusalCode: null,
    createdAt: '2026-10-23T12:00:00.000Z',
    updatedAt: '2026-10-23T12:00:01.000Z',
  });

  it('is one request under its own id, with the tier the trader accepted; done answers with the reverse', async () => {
    const { api, typed } = fakeApi();
    api.reverse.mockResolvedValue(ok(reverse('done')));
    const intent: Intent = { op: 'reverse', input: request };
    expect(intentId(intent)).toBe('reverse:abc');
    expect(await runIntent(typed, USER, intent)).toMatchObject({ kind: 'done', reverse: { status: 'done', newPositionId: 'pos-2' } });
    expect(api.reverse).toHaveBeenCalledTimes(1);
    expect(api.reverse.mock.calls[0]![0]).toEqual(request);
    expect(api.placeOrder).not.toHaveBeenCalled();
  });

  it('a working reverse is sent again under the same id until it ends', async () => {
    const { api, typed } = fakeApi();
    api.reverse.mockResolvedValueOnce(ok(reverse('closing'))).mockResolvedValueOnce(ok(reverse('done')));
    expect(await runIntent(typed, USER, { op: 'reverse', input: request })).toMatchObject({ kind: 'done', reverse: { status: 'done' } });
    expect(api.reverse.mock.calls.map((c) => c[0].clientRequestId)).toEqual(['reverse:abc', 'reverse:abc']);
  });

  it('an unknown answer keeps the note; Check sends the same request id again, which carries it on', async () => {
    const { api, typed } = fakeApi();
    api.reverse.mockResolvedValueOnce(failure('uncertain', undefined, 504));
    expect(await runIntent(typed, USER, { op: 'reverse', input: request })).toEqual({ kind: 'uncertain', id: 'reverse:abc' });
    api.reverse.mockResolvedValueOnce(ok(reverse('done')));
    expect(await checkPending(typed, USER, pendingFor('reverse:abc'))).toMatchObject({ kind: 'done', reverse: { status: 'done' } });
    expect(api.reverse.mock.calls.map((c) => c[0])).toEqual([request, request]);
    expect(readPending(USER)).toEqual({ state: 'none' });
  });
});

describe('runIntent: unknown outcomes', () => {
  it('a 5xx answer to an open is uncertain and keeps the device note and the saved intent', async () => {
    const { api, typed } = fakeApi();
    api.placeOrder.mockResolvedValue(failure('uncertain', undefined, 503));
    const outcome = await runIntent(typed, USER, openIntent);
    expect(outcome).toEqual({ kind: 'uncertain', id: 'open-abc' });
    expect(readPending(USER).state).toBe('pending');
    expect(storage.data.has(pendingKey(USER))).toBe(true);
    expect(loadIntent(USER, 'open-abc')).toEqual(openIntent);
    expect(api.placeOrder).toHaveBeenCalledTimes(1);
  });

  it.each(['trade.mark_missing', 'trade.mark_unusable'])('%s is a definite refusal and clears the note', async (code) => {
    const { api, typed } = fakeApi();
    api.placeOrder.mockResolvedValue(failure('uncertain', code, 503));
    const outcome = await runIntent(typed, USER, openIntent);
    expect(outcome.kind).toBe('refused');
    expect(readPending(USER)).toEqual({ state: 'none' });
    expect(storage.data.has(intentKeyFor('open-abc'))).toBe(false);
  });

  it('an unrelated 5xx code stays uncertain', async () => {
    const { api, typed } = fakeApi();
    api.placeOrder.mockResolvedValue(failure('uncertain', 'trade.internal', 500));
    expect((await runIntent(typed, USER, openIntent)).kind).toBe('uncertain');
    expect(readPending(USER).state).toBe('pending');
  });

  it('a request that throws is uncertain and keeps the note', async () => {
    const { api, typed } = fakeApi();
    api.placeOrder.mockRejectedValue(new Error('network'));
    expect(await runIntent(typed, USER, openIntent)).toEqual({ kind: 'uncertain', id: 'open-abc' });
    expect(readPending(USER).state).toBe('pending');
  });
});

describe('checkPending: open', () => {
  async function startUncertainOpen() {
    const fake = fakeApi();
    fake.api.placeOrder.mockResolvedValue(failure('uncertain', undefined, 504));
    await runIntent(fake.typed, USER, openIntent);
    return fake;
  }

  it('finds nothing: says "not found", sends no write, keeps the note', async () => {
    const { api, typed } = await startUncertainOpen();
    api.orders.mockResolvedValue(ok([order({ clientOrderId: 'someone-else' })]));
    const outcome = await checkPending(typed, USER, pendingFor('open-abc'));
    expect(outcome).toEqual({ kind: 'uncertain', id: 'open-abc', notFound: true });
    expect(api.placeOrder).toHaveBeenCalledTimes(1); // only the original attempt
    expect(readPending(USER).state).toBe('pending');
    expect(loadIntent(USER, 'open-abc')).toEqual(openIntent);
  });

  it('the order found by its request id is the answer: done, nothing re-sent, note cleared', async () => {
    const { api, typed } = await startUncertainOpen();
    api.orders.mockResolvedValue(ok([order({ orderId: 'ord-9', clientOrderId: 'open-abc' })]));
    const outcome = await checkPending(typed, USER, pendingFor('open-abc'), { resend: false });
    expect(outcome).toMatchObject({ kind: 'done', order: { orderId: 'ord-9' } });
    expect(api.placeOrder).toHaveBeenCalledTimes(1);
    expect(readPending(USER)).toEqual({ state: 'none' });
    expect(loadIntent(USER, 'open-abc')).toBeNull();
  });

  it('a found order the book rejected with nothing filled is a refusal, and nothing is re-sent', async () => {
    const { api, typed } = await startUncertainOpen();
    api.orders.mockResolvedValue(
      ok([order({ clientOrderId: 'open-abc', status: 'rejected', filledQty: '0', refusalCode: 'trade.futures_price_outside_band' })]),
    );
    const outcome = await checkPending(typed, USER, pendingFor('open-abc'));
    expect(outcome).toMatchObject({ kind: 'refused', refusal: { code: 'trade.futures_price_outside_band' } });
    expect(api.placeOrder).toHaveBeenCalledTimes(1);
    expect(readPending(USER)).toEqual({ state: 'none' });
  });

  it('a failed order read is uncertain (not "not found"), sends nothing and keeps the note', async () => {
    const { api, typed } = await startUncertainOpen();
    api.orders.mockResolvedValue(failure('uncertain', undefined, 503));
    const outcome = await checkPending(typed, USER, pendingFor('open-abc'));
    expect(outcome).toEqual({ kind: 'uncertain', id: 'open-abc' });
    expect(api.placeOrder).toHaveBeenCalledTimes(1);
    expect(readPending(USER).state).toBe('pending');
  });

  it('resend sends exactly one more order with the SAME client order id', async () => {
    const { api, typed } = await startUncertainOpen();
    api.placeOrder.mockResolvedValue(ok(order()));
    const outcome = await checkPending(typed, USER, pendingFor('open-abc'), { resend: true });
    expect(outcome).toMatchObject({ kind: 'done', order: { orderId: 'ord-1' } });
    expect(api.placeOrder).toHaveBeenCalledTimes(2);
    expect(api.placeOrder.mock.calls[1]![0]).toEqual(api.placeOrder.mock.calls[0]![0]);
    expect(api.placeOrder.mock.calls[1]![0].clientOrderId).toBe('open-abc');
    expect(api.orders).not.toHaveBeenCalled();
    expect(readPending(USER)).toEqual({ state: 'none' });
    expect(loadIntent(USER, 'open-abc')).toBeNull();
  });

  it('a resend that is still unknown keeps the note and the saved intent', async () => {
    const { api, typed } = await startUncertainOpen();
    const outcome = await checkPending(typed, USER, pendingFor('open-abc'), { resend: true });
    expect(outcome).toEqual({ kind: 'uncertain', id: 'open-abc' });
    expect(api.placeOrder).toHaveBeenCalledTimes(2);
    expect(readPending(USER).state).toBe('pending');
    expect(loadIntent(USER, 'open-abc')).toEqual(openIntent);
  });
});

describe('checkPending: close', () => {
  async function startUncertainClose() {
    const fake = fakeApi();
    fake.api.placeOrder.mockResolvedValue(failure('uncertain', undefined, 502));
    await runIntent(fake.typed, USER, closeIntent);
    return fake;
  }

  it('a position already closed is done, with no second close', async () => {
    const { api, typed } = await startUncertainClose();
    api.position.mockResolvedValue(ok(position({ status: 'closed' })));
    const outcome = await checkPending(typed, USER, pendingFor('close:pos-1'));
    expect(outcome).toMatchObject({ kind: 'done', position: { status: 'closed' } });
    expect(api.placeOrder).toHaveBeenCalledTimes(1); // only the original attempt
    expect(readPending(USER)).toEqual({ state: 'none' });
    expect(loadIntent(USER, 'close:pos-1')).toBeNull();
  });

  it('a failed position read is uncertain and keeps the note', async () => {
    const { api, typed } = await startUncertainClose();
    api.position.mockResolvedValue(failure('uncertain', undefined, 503));
    const outcome = await checkPending(typed, USER, pendingFor('close:pos-1'));
    expect(outcome).toEqual({ kind: 'uncertain', id: 'close:pos-1' });
    expect(api.placeOrder).toHaveBeenCalledTimes(1);
    expect(readPending(USER).state).toBe('pending');
    expect(loadIntent(USER, 'close:pos-1')).toEqual(closeIntent);
  });

  it('two sends of the same close intent pass the same client order id', async () => {
    const { api, typed } = await startUncertainClose();
    api.position.mockResolvedValue(ok(position({ status: 'open' })));
    api.placeOrder.mockResolvedValue(ok(order({ side: 'sell', reduceOnly: true })));
    const outcome = await checkPending(typed, USER, pendingFor('close:pos-1'));
    expect(outcome.kind).toBe('done');
    expect(api.placeOrder).toHaveBeenCalledTimes(2);
    expect(api.placeOrder.mock.calls[0]![0]).toMatchObject({ reduceOnly: true, amount: '1.250', clientOrderId: 'close-intent-1' });
    expect(api.placeOrder.mock.calls[1]).toEqual(api.placeOrder.mock.calls[0]);
    expect(readPending(USER)).toEqual({ state: 'none' });
  });
});

describe('checkPending: margin and leverage replays', () => {
  const cases: Array<{ name: string; intent: Intent; method: 'addMargin' | 'reduceMargin' | 'setLeverage' }> = [
    {
      name: 'add margin',
      method: 'addMargin',
      intent: { op: 'margin-add', input: { symbol: 'BTC/USDT:USDT', positionId: 'pos-1', amount: '5', clientAdjustmentId: 'adj-add-1' } },
    },
    {
      name: 'remove margin',
      method: 'reduceMargin',
      intent: {
        op: 'margin-reduce',
        input: { symbol: 'BTC/USDT:USDT', positionId: 'pos-1', amount: '2', clientAdjustmentId: 'adj-red-1' },
      },
    },
    {
      name: 'leverage',
      method: 'setLeverage',
      intent: { op: 'leverage', input: { symbol: 'BTC/USDT:USDT', positionId: 'pos-1', leverage: '3', clientAdjustmentId: 'adj-lev-1' } },
    },
  ];

  it.each(cases)('$name replays the saved request with the same clientAdjustmentId', async ({ intent, method }) => {
    const { api, typed } = fakeApi();
    api[method].mockResolvedValueOnce(failure('uncertain', undefined, 503));
    const first = await runIntent(typed, USER, intent);
    expect(first).toEqual({ kind: 'uncertain', id: intentId(intent) });

    api[method].mockResolvedValueOnce(ok(position()));
    const replay = await checkPending(typed, USER, pendingFor(intentId(intent)));
    expect(replay.kind).toBe('done');
    expect(api[method]).toHaveBeenCalledTimes(2);
    expect(api[method].mock.calls[1]![0]).toEqual(api[method].mock.calls[0]![0]);
    expect((api[method].mock.calls[1]![0] as { clientAdjustmentId: string }).clientAdjustmentId).toBe(
      (intent as { input: { clientAdjustmentId: string } }).input.clientAdjustmentId,
    );
    expect(api.position).not.toHaveBeenCalled(); // no read first: the request id makes the replay safe
    expect(api.positions).not.toHaveBeenCalled();
    expect(readPending(USER)).toEqual({ state: 'none' });
    expect(loadIntent(USER, intentId(intent))).toBeNull();
  });
});

describe('guards', () => {
  it('a second write is blocked while a note is pending, and sends nothing', async () => {
    const { api, typed } = fakeApi();
    api.placeOrder.mockResolvedValue(failure('uncertain', undefined, 503));
    await runIntent(typed, USER, openIntent);
    const other: Intent = {
      op: 'close',
      positionId: 'pos-2',
      symbol: 'BTC/USDT:USDT',
      side: 'short',
      size: '2',
      clientCloseId: 'close-intent-2',
    };
    const outcome = await runIntent(typed, USER, other);
    expect(outcome).toMatchObject({ kind: 'blocked', reason: 'pending' });
    expect(api.placeOrder).toHaveBeenCalledTimes(1);
    expect(loadIntent(USER, 'close:pos-2')).toBeNull();
  });

  it('checkPending with no saved intent is blocked as unreadable and sends nothing', async () => {
    const { api, typed } = fakeApi();
    const outcome = await checkPending(typed, USER, { kind: 'position', id: 'ghost', symbol: 'BTC/USDT:USDT', startedAt: Date.now() });
    expect(outcome).toEqual({ kind: 'blocked', reason: 'unreadable' });
    expect(api.placeOrder).not.toHaveBeenCalled();
  });
});

describe('a split open (D-orders-06): above the max-order, placed as children keyed by the open id', () => {
  const splitIntent: Intent = {
    op: 'open',
    input: { ...openInput, size: '2', type: 'limit', price: '120', priceCorrection: 'adjust', split: true },
  };
  const child = (n: number, over: Partial<FuturesOrder> = {}) =>
    order({ orderId: `ord-${n}`, clientOrderId: `open-abc:${n}:0a1b2c3d`, qty: '1', status: 'open', filledQty: '0', ...over });

  it('goes to the split door once with the same body as one order, and answers every child', async () => {
    const { api, typed } = fakeApi();
    api.placeSplit.mockResolvedValue(ok({ parts: 2, orders: [child(1), child(2)], stopped: null }));
    const outcome = await runIntent(typed, USER, splitIntent);
    expect(outcome).toMatchObject({ kind: 'done', order: { orderId: 'ord-1' }, orders: [{ orderId: 'ord-1' }, { orderId: 'ord-2' }] });
    expect(outcome).not.toHaveProperty('stopped');
    expect(api.placeOrder).not.toHaveBeenCalled();
    expect(api.placeSplit.mock.calls[0]![0]).toEqual({
      symbol: 'BTC/USDT:USDT',
      side: 'buy',
      type: 'limit',
      amount: '2',
      price: '120',
      priceCorrection: 'adjust',
      leverage: '5',
      clientOrderId: 'open-abc',
    });
  });

  it('the margin tier the trader confirmed goes with the order, on both doors; none confirmed sends none', async () => {
    const { api, typed } = fakeApi();
    api.placeSplit.mockResolvedValue(ok({ parts: 2, orders: [child(1), child(2)], stopped: null }));
    api.placeOrder.mockResolvedValue(ok(child(1)));
    await runIntent(typed, USER, { op: 'open', input: { ...splitIntent.input, confirmTier: 3 } } as Intent);
    expect(api.placeSplit.mock.calls[0]![0]).toMatchObject({ clientOrderId: 'open-abc', confirmTier: 3 });
    await runIntent(typed, USER, { op: 'open', input: { ...openInput, clientOpenId: 'open-t2', confirmTier: 2 } });
    expect(api.placeOrder.mock.calls[0]![0]).toMatchObject({ clientOrderId: 'open-t2', confirmTier: 2 });
    await runIntent(typed, USER, { op: 'open', input: { ...openInput, clientOpenId: 'open-t0' } });
    expect(api.placeOrder.mock.calls[1]![0]).not.toHaveProperty('confirmTier');
  });

  it('children that all did nothing are the first one’s refusal; a split stopped early is done with what is live', async () => {
    const { api, typed } = fakeApi();
    const dead = { status: 'cancelled', refusalCode: 'trade.futures_order_unfilled' };
    api.placeSplit.mockResolvedValueOnce(ok({ parts: 2, orders: [child(1, dead), child(2, dead)], stopped: null }));
    expect(await runIntent(typed, USER, splitIntent)).toMatchObject({ kind: 'refused', refusal: { code: 'trade.futures_order_unfilled' } });
    const stopped = { child: 2, code: 'trade.limit_max_order', message: 'over' };
    api.placeSplit.mockResolvedValueOnce(ok({ parts: 2, orders: [child(1)], stopped }));
    expect(await runIntent(typed, USER, splitIntent)).toMatchObject({ kind: 'done', orders: [{ orderId: 'ord-1' }], stopped });
    expect(readPending(USER)).toEqual({ state: 'none' });
  });

  it('an unknown split reads its children on the contract and sends nothing until the trader asks', async () => {
    const { api, typed } = fakeApi();
    api.placeSplit.mockResolvedValueOnce(failure('uncertain', undefined, 504));
    await runIntent(typed, USER, splitIntent);
    // Another key that shares the prefix is not a child.
    api.ordersOn.mockResolvedValueOnce(ok([order({ clientOrderId: 'open-abc:x:1' }), order({ clientOrderId: 'open-abcd:1:0a1b2c3d' })]));
    expect(await checkPending(typed, USER, pendingFor('open-abc'))).toEqual({ kind: 'uncertain', id: 'open-abc', notFound: true });
    expect(api.ordersOn).toHaveBeenLastCalledWith('BTC/USDT:USDT');

    // Some of the size found: still nothing sent, the children found are named.
    api.ordersOn.mockResolvedValueOnce(ok([child(1)]));
    expect(await checkPending(typed, USER, pendingFor('open-abc'))).toMatchObject({
      kind: 'uncertain',
      notFound: true,
      found: [{ orderId: 'ord-1' }],
    });
    expect(api.placeSplit).toHaveBeenCalledTimes(1);

    // The whole size found, in key order: done, nothing sent, the note cleared.
    api.ordersOn.mockResolvedValueOnce(ok([child(2), child(1)]));
    const outcome = await checkPending(typed, USER, pendingFor('open-abc'));
    expect(outcome).toMatchObject({ kind: 'done', orders: [{ orderId: 'ord-1' }, { orderId: 'ord-2' }] });
    expect(api.placeSplit).toHaveBeenCalledTimes(1);
    expect(readPending(USER)).toEqual({ state: 'none' });
  });

  it('the trader’s second step sends the same split request again', async () => {
    const { api, typed } = fakeApi();
    api.placeSplit.mockResolvedValueOnce(failure('uncertain', undefined, 504));
    await runIntent(typed, USER, splitIntent);
    api.placeSplit.mockResolvedValueOnce(ok({ parts: 2, orders: [child(1), child(2)], stopped: null }));
    const outcome = await checkPending(typed, USER, pendingFor('open-abc'), { resend: true });
    expect(outcome).toMatchObject({ kind: 'done', orders: [{ orderId: 'ord-1' }, { orderId: 'ord-2' }] });
    expect(api.placeSplit.mock.calls[1]![0]).toEqual(api.placeSplit.mock.calls[0]![0]);
  });
});

describe('take profit and stop loss (J-derivatives-03)', () => {
  const leg = (over: Partial<ConditionalOrder> = {}): ConditionalOrder => ({
    id: 'tp-1',
    market: 'BTC/USDT:USDT',
    kind: 'take_profit',
    side: 'sell',
    quantity: '1',
    triggerPrice: '120',
    limitPrice: null,
    positionId: 'pos-1',
    attachment: 'take_profit',
    status: 'armed',
    cancelReason: null,
    failureReason: null,
    triggerSource: 'mark',
    createdAt: '2026-10-23T10:00:00.000Z',
    ...over,
  });
  const protect: Intent = {
    op: 'protection',
    input: { symbol: 'BTC/USDT:USDT', positionId: 'pos-1', takeProfit: '120', stopLoss: null, clientRequestId: 'tpsl:abc' },
  };
  const cancelTp: Intent = { op: 'cancel-trigger', input: { symbol: 'BTC/USDT:USDT', id: 'tp-1' } };

  it('a replace sends both legs under its request id and answers with what is armed', async () => {
    const { api, typed } = fakeApi();
    const armed = { positionId: 'pos-1', takeProfit: leg(), stopLoss: null };
    api.setProtection.mockResolvedValue(ok(armed));
    expect(await runIntent(typed, USER, protect)).toEqual({ kind: 'done', protection: armed });
    expect(api.setProtection).toHaveBeenCalledWith({
      positionId: 'pos-1',
      takeProfit: '120',
      stopLoss: null,
      clientRequestId: 'tpsl:abc',
      symbol: 'BTC/USDT:USDT',
    });
    expect(readPending(USER)).toEqual({ state: 'none' });
  });

  it.each([
    ['trade.protection_wrong_side', 400],
    ['trade.conditional_trigger_off', 503],
  ])('%s is a refusal in words that clears the device note', async (code, status) => {
    const { api, typed } = fakeApi();
    api.setProtection.mockResolvedValue(failure(status >= 500 ? 'uncertain' : 'rejected', code, status));
    const outcome = await runIntent(typed, USER, protect);
    expect(outcome.kind).toBe('refused');
    expect(outcome.kind === 'refused' && outcome.refusal.code).toBe(code);
    expect(readPending(USER)).toEqual({ state: 'none' });
    expect(loadIntent(USER, 'tpsl:abc')).toBeNull();
  });

  it('an unknown answer keeps the note; Check sends the same request id again, which the service replays', async () => {
    const { api, typed } = fakeApi();
    api.setProtection.mockResolvedValueOnce(failure('uncertain', undefined, 502));
    expect(await runIntent(typed, USER, protect)).toEqual({ kind: 'uncertain', id: 'tpsl:abc' });
    expect(readPending(USER).state).toBe('pending');
    api.setProtection.mockResolvedValueOnce(ok({ positionId: 'pos-1', takeProfit: leg(), stopLoss: null }));
    expect((await checkPending(typed, USER, pendingFor('tpsl:abc'))).kind).toBe('done');
    expect(api.setProtection.mock.calls[1]![0]).toEqual(api.setProtection.mock.calls[0]![0]);
    expect(readPending(USER)).toEqual({ state: 'none' });
  });

  it('a cancel is guarded like any write: blocked while another answer is unknown, and nothing is sent', async () => {
    const { api, typed } = fakeApi();
    api.setProtection.mockResolvedValueOnce(failure('uncertain', undefined, 502));
    await runIntent(typed, USER, protect);
    expect((await runIntent(typed, USER, cancelTp)).kind).toBe('blocked');
    expect(api.cancelConditional).not.toHaveBeenCalled();
  });

  it('an unknown cancel is looked up first: cancelled is done, armed is sent again, fired cannot be cancelled', async () => {
    const { api, typed } = fakeApi();
    api.cancelConditional.mockResolvedValue(failure('uncertain', undefined, 502));
    expect(await runIntent(typed, USER, cancelTp)).toEqual({ kind: 'uncertain', id: 'cancel-trigger:tp-1' });

    api.conditionalOrder.mockResolvedValueOnce(failure('uncertain', undefined, 502));
    expect((await checkPending(typed, USER, pendingFor('cancel-trigger:tp-1'))).kind).toBe('uncertain');

    api.conditionalOrder.mockResolvedValueOnce(ok(leg({ status: 'cancelled', cancelReason: 'cancelled' })));
    expect((await checkPending(typed, USER, pendingFor('cancel-trigger:tp-1'))).kind).toBe('done');
    expect(api.cancelConditional).toHaveBeenCalledTimes(1);
    expect(readPending(USER)).toEqual({ state: 'none' });

    await runIntent(typed, USER, cancelTp);
    api.conditionalOrder.mockResolvedValueOnce(ok(leg({ status: 'armed' })));
    api.cancelConditional.mockResolvedValueOnce(ok(leg({ status: 'cancelled', cancelReason: 'cancelled' })));
    expect((await checkPending(typed, USER, pendingFor('cancel-trigger:tp-1'))).kind).toBe('done');
    expect(api.cancelConditional).toHaveBeenCalledTimes(3);

    await runIntent(typed, USER, cancelTp);
    api.conditionalOrder.mockResolvedValueOnce(ok(leg({ status: 'filled' })));
    const fired = await checkPending(typed, USER, pendingFor('cancel-trigger:tp-1'));
    expect(fired.kind === 'refused' && fired.refusal.code).toBe('trade.conditional_not_cancellable');
    expect(api.cancelConditional).toHaveBeenCalledTimes(4);
    expect(readPending(USER)).toEqual({ state: 'none' });
  });

  describe('a stop on a position (J-derivatives-03 #5)', () => {
    const stop: Intent = {
      op: 'place-trigger',
      input: {
        symbol: 'BTC/USDT:USDT',
        kind: 'stop_market',
        side: 'sell',
        quantity: '0.5',
        triggerPrice: '95',
        triggerSource: 'last',
        clientOrderId: 'stop:abc',
      },
    };
    const armed = leg({ id: 'st-1', kind: 'stop_market', attachment: null, triggerSource: 'last', clientOrderId: 'stop:abc' });

    it('arms under its client id and answers with the armed order', async () => {
      const { api, typed } = fakeApi();
      api.createConditional.mockResolvedValue(ok(armed));
      expect(await runIntent(typed, USER, stop)).toEqual({ kind: 'done', trigger: armed });
      expect(api.createConditional).toHaveBeenCalledWith(stop.op === 'place-trigger' ? stop.input : null);
      expect(readPending(USER)).toEqual({ state: 'none' });
    });

    it.each([
      ['trade.trigger_source_unset', 400],
      ['trade.conditional_would_increase', 400],
      ['trade.conditional_trigger_off', 503],
    ])('%s is a refusal in words that clears the device note', async (code, status) => {
      const { api, typed } = fakeApi();
      api.createConditional.mockResolvedValue(failure(status >= 500 ? 'uncertain' : 'rejected', code, status));
      const outcome = await runIntent(typed, USER, stop);
      expect(outcome.kind === 'refused' && outcome.refusal.code).toBe(code);
      expect(readPending(USER)).toEqual({ state: 'none' });
    });

    it('an unknown answer is checked by sending the same client id again, which replays the stop already armed', async () => {
      const { api, typed } = fakeApi();
      api.createConditional.mockResolvedValueOnce(failure('uncertain', undefined, 502));
      expect(await runIntent(typed, USER, stop)).toEqual({ kind: 'uncertain', id: 'stop:abc' });

      api.createConditional.mockResolvedValueOnce(failure('uncertain', undefined, 502));
      expect((await checkPending(typed, USER, pendingFor('stop:abc'))).kind).toBe('uncertain');
      expect(readPending(USER).state).toBe('pending');

      api.createConditional.mockResolvedValueOnce(ok(armed));
      expect(await checkPending(typed, USER, pendingFor('stop:abc'))).toEqual({ kind: 'done', trigger: armed });
      expect(api.createConditional).toHaveBeenCalledTimes(3);
      expect(new Set(api.createConditional.mock.calls.map((c) => JSON.stringify(c[0])))).toEqual(
        new Set([JSON.stringify(stop.op === 'place-trigger' ? stop.input : null)]),
      );
      expect(readPending(USER)).toEqual({ state: 'none' });
    });
  });
});
