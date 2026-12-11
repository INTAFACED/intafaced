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


  it('an open with a take profit and stop loss sends them with the order (J-derivatives-03 #4)', async () => {
    const { api, typed } = fakeApi();
    api.placeOrder.mockResolvedValue(ok(order()));
    const intent: Intent = { op: 'open', input: { ...openInput, takeProfit: '110', stopLoss: '90' } };
    expect(await runIntent(typed, USER, intent)).toMatchObject({ kind: 'done' });
    expect(api.placeOrder.mock.calls[0]![0]).toMatchObject({ clientOrderId: 'open-abc', takeProfit: '110', stopLoss: '90' });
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
    expect(api.placeOrder).toHaveBeenCalledTimes(1);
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
    expect(api.placeOrder).toHaveBeenCalledTimes(1);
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
    expect(api.position).not.toHaveBeenCalled();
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
