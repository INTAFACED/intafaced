import { describe, expect, it } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { createPayMutationGuard, createPersonalPayApi, wasPlacedUnderHeldReference } from '../pay-api';
import type { Offer, TakeQuote, Trade } from '../schemas';
import { takeRequest } from './p2p-model';

const ME = '11111111-1111-4111-8111-111111111111';
const MAKER = '22222222-2222-4222-8222-222222222222';
const OFFER_ID = '33333333-3333-4333-8333-333333333333';

const offer = (over: Partial<Offer> = {}): Offer => ({
  takerRequirements: null,
  autoReply: '',
  id: OFFER_ID,
  makerId: MAKER,
  side: 'sell',
  asset: 'USDT',
  fiatCurrency: 'EUR',
  priceType: 'fixed',
  price: '0.92',
  minAmount: '10',
  maxAmount: '500',
  remainingAmount: '300',
  methods: ['sepa'],
  terms: '',
  status: 'active',
  createdAt: '2026-10-17T00:00:00Z',
  totalAmount: '500',
  filledAmount: '0',
  tradesCompleted: 0,
  nonInstantMethods: [],
  acceptsNonInstant: false,
  releaseWindowSeconds: null,
  pauseReason: null,
  closeReason: null,
  visibility: 'public',
  statusSince: '2026-10-17T00:00:00Z',
  relistedFrom: null,
  ...over,
});
const quote = (over: Partial<TakeQuote> = {}): TakeQuote => ({
  amount: '100',
  price: '0.92',
  fiatAmount: '92',
  feeBps: 30,
  fee: '0.3',
  netAmount: '99.7',
  reservationExpiresAt: '2026-10-18T10:15:00.000Z',
  ...over,
});
const trade = (tradeId: string, over: Partial<Trade> = {}): Trade => ({
  id: tradeId,
  offerId: OFFER_ID,
  sellerId: MAKER,
  buyerId: ME,
  asset: 'USDT',
  amount: '100',
  fiatCurrency: 'EUR',
  fiatAmount: '92',
  price: '0.92',
  method: 'sepa',
  status: 'escrowed',
  resolution: null,
  deadlineAt: '2026-10-18T10:30:00.000Z',
  createdAt: '2026-10-18T10:00:00.000Z',
  escrowedAt: '2026-10-18T10:00:01.000Z',
  resolvedAt: null,
  settledAt: null,
  sharedFrom: false,
  releaseWindowSeconds: null,
  escrowKind: 'ledger',
  contract: null,
  // What `trades.get` adds to every order it returns.
  terms: null,
  displayStatus: 'waiting_for_buyer_to_pay',
  feeBps: 30,
  fee: null,
  netAmount: null,
  settlement: { instant: true },
  releasePreview: null,
  escrowHeld: '100',
  reminders: { count: 0, lastAt: null, nextAt: null, max: null },
  mismatch: null,
  paymentValidation: { blocker: null },
  cancelReason: null,
  ...over,
});
const asked = (current = offer()) => {
  const checked = takeRequest(current, '100', 'sepa');
  if (!checked.ok) throw new Error('fixture request is invalid');
  return checked.request;
};
const ok = (data: unknown) => new Response(JSON.stringify({ result: { data } }));
const refusal = (status: number, code: string, message = 'refused') =>
  new Response(JSON.stringify({ error: { message, data: { intafacedCode: code } } }), { status });

type Call = { procedure: string; method: string; body?: Record<string, unknown>; input?: Record<string, unknown> };
/** A tiny stand-in for svc-p2p. `routes` answer by procedure name; every call is recorded in order. */
function service(routes: Record<string, (call: Call) => Response | Promise<Response>>) {
  const calls: Call[] = [];
  const api = createApiClient({
    fetch: async (url, options) => {
      const parsed = new URL(String(url), 'http://isolated.invalid');
      const procedure = parsed.pathname.split('/').at(-1)!;
      const call: Call = {
        procedure,
        method: options?.method ?? 'GET',
        ...(options?.body ? { body: JSON.parse(String(options.body)) } : {}),
        ...(parsed.searchParams.get('input') ? { input: JSON.parse(parsed.searchParams.get('input')!) } : {}),
      };
      calls.push(call);
      const route = routes[procedure];
      if (!route) throw new Error(`unexpected call ${procedure}`);
      return route(call);
    },
  });
  return { api, calls, posts: () => calls.filter((call) => call.method === 'POST') };
}
const fresh = () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
  return { guard: createPayMutationGuard(storage), values };
};
const journalKey = `${ME}:take:${OFFER_ID}`;
const reviewed = (q = quote()) => ({ quote: q, current: () => true });

describe('a resend under the held reference', () => {
  const bare404 = () => new Response('', { status: 404 });
  it('clears the stored id only on the service’s own “no such order” answer; a bare 404 is unconfirmed', async () => {
    let posts = 0;
    let gets = 0;
    const svc = service({
      'offers.get': () => ok(offer()),
      'trades.quote': () => ok(quote()),
      'trades.take': () => (++posts === 1 ? refusal(503, 'gateway.timeout') : refusal(400, 'p2p.insufficient_offer_liquidity')),
      // The first look-up is the service's answer; the look-up after the refusal is a bare 404 with no code.
      'trades.get': () => (++gets <= 1 ? refusal(404, 'p2p.trade_not_found') : bare404()),
    });
    const { guard } = fresh();
    const pay = createPersonalPayApi(svc.api, ME, guard);
    await pay.takeOffer(offer(), asked(), reviewed());
    const again = await pay.takeOffer(offer(), asked(), reviewed());
    expect(again).toMatchObject({ ok: false, reason: 'uncertain', code: 'pay.take_unconfirmed' });
    expect(guard.status(journalKey)).toBe('uncertain');
  });
  it('does not resend at all when the first look-up is a bare 404', async () => {
    let posts = 0;
    const svc = service({
      'offers.get': () => ok(offer()),
      'trades.quote': () => ok(quote()),
      'trades.take': () => (++posts === 1 ? refusal(503, 'gateway.timeout') : ok(trade('x'))),
      'trades.get': () => bare404(),
    });
    const { guard } = fresh();
    const pay = createPersonalPayApi(svc.api, ME, guard);
    await pay.takeOffer(offer(), asked(), reviewed());
    const again = await pay.takeOffer(offer(), asked(), reviewed());
    expect(again).toMatchObject({ ok: false, reason: 'uncertain', code: 'pay.take_unconfirmed' });
    expect(svc.posts()).toHaveLength(1);
    expect(guard.status(journalKey)).toBe('uncertain');
  });
  it('marks an order that the resend placed for the first time, and not one the service already had', async () => {
    let posts = 0;
    let placedId: string | null = null;
    let down = true;
    const svc = service({
      'offers.get': () => ok(offer()),
      'trades.quote': () => ok(quote()),
      'trades.take': (call) => {
        if (++posts === 1) return refusal(503, 'gateway.timeout');
        placedId = String(call.body!.tradeId);
        return ok(trade(placedId));
      },
      'trades.get': (call) =>
        down
          ? refusal(503, 'gateway.timeout')
          : placedId === String(call.input!.tradeId)
            ? ok(trade(placedId))
            : refusal(404, 'p2p.trade_not_found'),
    });
    const { guard } = fresh();
    const pay = createPersonalPayApi(svc.api, ME, guard);
    await pay.takeOffer(offer(), asked(), reviewed());
    down = false;
    const again = await pay.takeOffer(offer(), asked(), reviewed());
    expect(again).toMatchObject({ ok: true });
    if (again.ok) expect(wasPlacedUnderHeldReference(again.data)).toBe(true);

    // The first attempt did land: the resend finds it and places nothing.
    const landed = (() => {
      let id = '';
      let n = 0;
      return service({
        'offers.get': () => ok(offer()),
        'trades.quote': () => ok(quote()),
        'trades.take': (call) => {
          if (++n === 1) id = String(call.body!.tradeId);
          return refusal(503, 'gateway.timeout');
        },
        'trades.get': (call) => (n > 0 && String(call.input!.tradeId) === id && !down2() ? ok(trade(id)) : refusal(503, 'gateway.timeout')),
      });
    })();
    let isDown = true;
    function down2() {
      return isDown;
    }
    const second = fresh();
    const pay2 = createPersonalPayApi(landed.api, ME, second.guard);
    await pay2.takeOffer(offer(), asked(), reviewed());
    isDown = false;
    const found = await pay2.takeOffer(offer(), asked(), reviewed());
    expect(found).toMatchObject({ ok: true });
    if (found.ok) expect(wasPlacedUnderHeldReference(found.data)).toBe(false);
  });
});

describe('the seller’s available balance', () => {
  const balance = (balances: Record<string, { free: string; used: string; total: string }>) =>
    service({ balance: () => new Response(JSON.stringify({ timestamp: 1, datetime: '2026-10-18T10:00:00.000Z', balances })) });
  it('reads the free quantity of the asset from the account balance read', async () => {
    const svc = balance({ USDT: { free: '530.152142', used: '10', total: '540.152142' } });
    const pay = createPersonalPayApi(svc.api, ME, fresh().guard);
    expect(await pay.availableBalance('USDT')).toEqual({ ok: true, data: '530.152142' });
  });
  it('uses the asset exactly as named before another casing', async () => {
    const svc = balance({ usdt: { free: '5', used: '0', total: '5' }, USDT: { free: '9', used: '0', total: '9' } });
    const pay = createPersonalPayApi(svc.api, ME, fresh().guard);
    expect(await pay.availableBalance('USDT')).toEqual({ ok: true, data: '9' });
  });
  it('treats an asset the read does not list as none held', async () => {
    const svc = balance({ BTC: { free: '1', used: '0', total: '1' } });
    const pay = createPersonalPayApi(svc.api, ME, fresh().guard);
    expect(await pay.availableBalance('USDT')).toEqual({ ok: true, data: '0' });
  });
  it('returns the failure when the read fails, and reads nothing when signed out', async () => {
    const down = service({ balance: () => new Response('', { status: 503 }) });
    expect(await createPersonalPayApi(down.api, ME, fresh().guard).availableBalance('USDT')).toMatchObject({ ok: false });
    const out = service({});
    expect(await createPersonalPayApi(out.api, null, fresh().guard).availableBalance('USDT')).toMatchObject({
      ok: false,
      reason: 'unauthorized',
    });
    expect(out.calls).toHaveLength(0);
  });
});

describe('looking up an earlier order', () => {
  async function checked(response: () => Response) {
    let posts = 0;
    const svc = service({
      'offers.get': () => ok(offer()),
      'trades.quote': () => ok(quote()),
      'trades.take': () => (++posts, refusal(503, 'gateway.timeout')),
      'trades.get': response,
    });
    const pay = createPersonalPayApi(svc.api, ME, fresh().guard);
    await pay.takeOffer(offer(), asked(), reviewed());
    return pay.reconcileTake(offer());
  }
  it('says “not found” only for the service’s own answer', async () => {
    expect(await checked(() => refusal(404, 'p2p.trade_not_found'))).toMatchObject({ ok: false, code: 'pay.take_not_found' });
  });
  it('calls a bare 404 unconfirmed', async () => {
    expect(await checked(() => new Response('', { status: 404 }))).toMatchObject({ ok: false, code: 'pay.take_unconfirmed' });
  });
});
