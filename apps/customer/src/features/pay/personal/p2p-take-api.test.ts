import { describe, expect, it } from 'vitest';
import { createApiClient } from '../../../shared/api';
import { createPayMutationGuard, createPersonalPayApi } from '../pay-api';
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
});
