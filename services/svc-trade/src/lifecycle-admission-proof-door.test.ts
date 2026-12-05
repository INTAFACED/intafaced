import Fastify from 'fastify';
import { serviceAuthHeadersForBody, type ServiceName } from '@intafaced/contracts';
import { MATCHING_SUBMIT_ORDER, TRADE_LIFECYCLE_ADMISSION_PROOF } from '@intafaced/exchange-contract';
import { describe, expect, it } from 'vitest';
import { registerLifecycleAdmissionProofDoor } from './lifecycle-admission-proof-door.js';
import { decideMarketAction, type MarketLifecyclePort } from './market-lifecycle.js';
import { READY_MARKET_LIFECYCLE, readyMarket } from './spot/testing.js';
import { TradeService } from './spot/trade-service.js';
import type { Market } from './spot/types.js';

const SECRET = 'lifecycle-admission-door-test-secret-0123456789';
const MARKET_ID = '0b6f3c1e-2a4d-4e8f-9c7b-5d1a2e3f4a5b';
const NOW = new Date('2026-08-24T16:00:00.000Z');

/**
 * The door runs TradeService's own lifecycle gate (`lifecycleProofForSymbol`, the gate spot placement passes); only the
 * market read and the lifecycle source are set, so no database is needed.
 */
function tradeWith(markets: Record<string, Market>, lifecycle: MarketLifecyclePort): TradeService {
  const trade = Object.create(TradeService.prototype) as TradeService;
  Object.assign(trade, {
    marketLifecycle: lifecycle,
    now: () => NOW,
    marketBySymbol: async (symbol: string) => markets[symbol] ?? null,
  });
  return trade;
}

function door(trade: TradeService) {
  const app = Fastify({ logger: false });
  registerLifecycleAdmissionProofDoor(app, {
    internalSecret: SECRET,
    admit: (input) => trade.lifecycleProofForSymbol(input.symbol, input.action, input.orderType),
  });
  return app;
}

const call = (app: ReturnType<typeof door>, body: unknown, caller: ServiceName | null = 'svc-fix') => {
  const payload = JSON.stringify(body);
  return app.inject({
    method: 'POST',
    url: TRADE_LIFECYCLE_ADMISSION_PROOF.path,
    headers: { 'content-type': 'application/json', ...(caller ? serviceAuthHeadersForBody(caller, SECRET, payload) : {}) },
    payload,
  });
};

const OPEN = readyMarket(MARKET_ID, { symbol: 'BTC/USDT' });
/** The lifecycle owner's answer for a halted book: only risk-reducing actions, by its halt reason. */
const HALTED_LIFECYCLE: MarketLifecyclePort = {
  async snapshot(market) {
    const open = await READY_MARKET_LIFECYCLE.snapshot(market);
    return {
      ...open,
      state: 'HALTED',
      reasonCategory: 'OPERATOR',
      reasonCode: 'trade.market_halted',
      allowedActions: ['CANCEL', 'REDUCE', 'CLOSE'],
    };
  },
  admit: decideMarketAction,
};

describe('the lifecycle admission proof door', () => {
  it('answers svc-fix the market id and an ELIGIBLE proof that a matching submit on that market carries', async () => {
    const app = door(tradeWith({ 'BTC/USDT': OPEN }, READY_MARKET_LIFECYCLE));
    const res = await call(app, { symbol: 'BTC/USDT', action: 'PLACE', orderType: 'limit' });
    expect(res.statusCode, res.body).toBe(200);
    const reply = TRADE_LIFECYCLE_ADMISSION_PROOF.output.parse(res.json());
    expect(reply.marketId).toBe(MARKET_ID);
    expect(reply.proof).toMatchObject({ action: 'PLACE', decision: 'ELIGIBLE', snapshot: { marketId: MARKET_ID, state: 'OPEN' } });
    const submit = MATCHING_SUBMIT_ORDER.input.safeParse({
      orderId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      accountId: 'acct-desk',
      type: 'limit',
      side: 'buy',
      qty: '1',
      price: '100',
      tif: 'GTC',
      lifecycleProof: reply.proof,
    });
    expect(submit.success, JSON.stringify(submit.error?.issues)).toBe(true);
  });

  it('a post-only order gets a PLACE_POST_ONLY proof', async () => {
    const app = door(tradeWith({ 'BTC/USDT': OPEN }, READY_MARKET_LIFECYCLE));
    const res = await call(app, { symbol: 'BTC/USDT', action: 'PLACE_POST_ONLY', orderType: 'limit' });
    expect(res.json().proof.action).toBe('PLACE_POST_ONLY');
  });

  it('a halted market refuses by name, with no proof', async () => {
    const app = door(tradeWith({ 'BTC/USDT': OPEN }, HALTED_LIFECYCLE));
    const res = await call(app, { symbol: 'BTC/USDT', action: 'PLACE', orderType: 'limit' });
    expect(res.statusCode, res.body).toBe(409);
    expect(res.json()).toMatchObject({ code: 'trade.market_halted' });
    expect(res.json().proof).toBeUndefined();
  });

  it('an unknown symbol refuses trade.market_not_found', async () => {
    const app = door(tradeWith({}, READY_MARKET_LIFECYCLE));
    const res = await call(app, { symbol: 'NOPE/USDT', action: 'PLACE', orderType: 'limit' });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe('trade.market_not_found');
  });

  it('refuses an unsigned call, any caller but svc-fix, and an action it does not issue', async () => {
    const app = door(tradeWith({ 'BTC/USDT': OPEN }, READY_MARKET_LIFECYCLE));
    const body = { symbol: 'BTC/USDT', action: 'PLACE', orderType: 'limit' };
    expect((await call(app, body, null)).statusCode).toBe(401);
    expect((await call(app, body, 'svc-execution')).statusCode).toBe(403);
    const amend = await call(app, { ...body, action: 'AMEND' });
    expect(amend.statusCode).toBe(400);
    expect(amend.json().code).toBe('trade.lifecycle_admission_invalid');
  });
});
