import type { ABROAD_PAY } from '@intafaced/personal-pay-contract';
import { NO_GUARD, payOnceAddress, purposeOf, spendTypedData, type SpendTerms } from '@intafaced/personal-pay-vault';
import { agreedText, partsOf, priceAbroad, totalOf, type Agreed } from '@intafaced/rail-kit';
import { expect, it, vi } from 'vitest';
import type { z } from 'zod';
import type { AbroadPrice } from '@intafaced/personal-pay-contract';
import type { ApiClient } from '../../../shared/api';
import { abroadPay } from '../rooms/pay/abroad';
import type { SpendDeps } from './spend';

const hex = (byte: string) => `0x${byte.repeat(20)}` as const,
  [ME, TOKEN, PARTNER, OTHER] = [hex('11'), hex('22'), hex('33'), hex('44')],
  ID = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11',
  CODE = 'upi://pay?pa=store@simulated&pn=Simulated%20Dosa&cu=INR&am=450&tr=T-1',
  E18 = 10n ** 18n;
const partial = <T>(some: Partial<T>): T => some as T;
type Body = z.input<(typeof ABROAD_PAY)['input']>;
/** Our service as it is, with one thing in it that isn't what the person read. */
interface Lie {
  terms?: (t: SpendTerms) => SpendTerms;
  agreed?: (a: Agreed) => Agreed;
  signed?: (message: Record<string, string>) => Record<string, string>;
  /** The shop's name on the page. */
  shown?: string;
  to?: `0x${string}`;
  chainId?: number;
  lastsMs?: number;
  /** The answer to the signature never arrives. */
  lost?: boolean;
  off?: boolean;
}
function service(lie: Lie = {}) {
  const at = Date.now(),
    parts = partsOf({ amount: '450', charge: null, asksTip: false })!,
    quote = (source: string) => ({ source, origin: source, perDollar: 90n * E18, at }),
    rate = { perDollar: 90n * E18, at, from: [quote('a'), quote('b')] },
    cost = priceAbroad(totalOf(parts), rate.perDollar),
    agreed = { code: CODE, shop: 'Dosa Ek', currency: 'INR', parts, rate, price: cost } as const,
    text = agreedText(lie.agreed?.(agreed) ?? agreed),
    until = BigInt(Math.floor(at / 1000)) + 1_800n,
    terms: SpendTerms = {
      ...{ payer: ME, partner: PARTNER, guard: NO_GUARD, amount: cost.amount, ours: cost.ours, purpose: purposeOf(ID, text), until },
      ...lie.terms?.({ payer: ME, partner: PARTNER, guard: NO_GUARD, ...cost, purpose: purposeOf(ID, text), until }),
    },
    sum = (x: bigint) => String(Number(x) / 1e6),
    price: AbroadPrice = {
      ...{ total: '450.00', bill: '450.00', charge: '0.00', tip: '0.00', amount: sum(cost.amount), ours: sum(cost.ours) },
      ...{ perDollar: '90', rateAt: at, goodUntil: new Date(at + 60_000).toISOString() },
    },
    domain = { name: 'USD Coin', version: '2', chainId: lie.chainId ?? 31337, verifyingContract: TOKEN },
    typed = spendTypedData(domain, lie.to ?? payOnceAddress(TOKEN), {
      terms,
      validBefore: BigInt(Math.floor((at + (lie.lastsMs ?? 120_000)) / 1000)),
    }),
    // What a service sends: every figure of the message as text.
    plain = Object.fromEntries(Object.entries(typed.message).map(([name, value]) => [name, String(value)])),
    spend = {
      ...{ id: ID, way: 'shop-in', state: 'to_sign', final: false, amount: sum(cost.amount), payee: 'Dosa Ek', title: 'INR 450.00' },
      ...{ agreed: text, no: null, signBefore: null, until: null, refunded: '0', refunds: [], transaction: null },
      createdAt: new Date(at).toISOString(),
    },
    bodies: Body[] = [],
    signatures: unknown[] = [];
  const scopedRest = vi.fn(async (module: string, path: string, schema: z.ZodType, { body }: { body?: unknown } = {}) => {
    const ok = (data: unknown) => ({ ok: true as const, data: module === 'money' ? data : schema.parse(data) });
    if (module === 'money') return ok({ ward: { offSince: lie.off ? '2027-01-01T00:00:00Z' : null, left: null, frees: [] } });
    if (path === '/v1/abroad/payments') {
      bodies.push(body as Body);
      return ok({ id: ID });
    }
    if (path.endsWith('/words')) {
      const toSign = [{ id: ID, typedData: { ...typed, message: lie.signed?.(plain) ?? plain } }],
        said = { chainId: 31337, token: TOKEN, partner: PARTNER, guard: NO_GUARD, ours: sum(cost.ours), until: String(until) };
      return signatures.length
        ? ok({ spend: { ...spend, state: 'sending' }, toSign: [], terms: null })
        : ok({ spend, toSign, terms: said });
    }
    signatures.push(body);
    return lie.lost ? { ok: false as const, reason: 'invalid_response', message: '' } : ok({ ...spend, state: 'sending' });
  });
  const sign = vi.fn<SpendDeps['sign']>(async () => ({ status: 'signed', signature: `0x${'1'.repeat(130)}` })),
    user = { read: () => 'ada' as string | null, watch: () => () => undefined },
    address = { read: () => ME as string | null, watch: () => () => undefined };
  const pay = () =>
    abroadPay({
      ...{ api: () => partial<ApiClient>({ scopedRest: scopedRest as never }), userId: user, address, sign, moved: () => undefined },
      alone: async (_, work) => ({ done: await work() }),
    }).pay(ID, { code: CODE, shop: lie.shown ?? 'Dosa Ek' }, price);
  return { pay, sign, bodies, signatures };
}

it('signs the price that was read, once, and hands it in', async () => {
  const s = service();
  await s.pay();
  expect(s.bodies).toEqual([expect.objectContaining({ id: ID, code: CODE, dollars: '5.1' })]);
  expect(s.signatures).toHaveLength(1);
  // Pressed again after a lost answer: it is signed already, so the wallet isn't asked a second time.
  await s.pay();
  expect(s.sign).toHaveBeenCalledTimes(1);
});

// Catches: a wallet that signs away something else than what stood in front of whoever pays.
it.each<[string, Lie]>([
  ['another amount', { terms: (t) => ({ ...t, amount: t.amount + 1n }) }],
  ['more for us', { terms: (t) => ({ ...t, ours: t.ours + 1n }) }],
  ['another partner', { terms: (t) => ({ ...t, partner: OTHER }) }],
  ['a later end', { terms: (t) => ({ ...t, until: t.until + 1n }) }],
  ['a text nobody read', { terms: (t) => ({ ...t, purpose: purposeOf(ID, 'something else') }) }],
  ['another payment’s text', { terms: (t) => ({ ...t, purpose: purposeOf(OTHER, 'x') }) }],
  ['another shop', { shown: 'Chai Do' }],
  ['straight to somebody', { to: OTHER }],
  ['from another wallet', { signed: (m) => ({ ...m, from: OTHER }) }],
  ['a number of its own', { signed: (m) => ({ ...m, nonce: `0x${'5'.repeat(64)}` }) }],
  ['for two days', { lastsMs: 172_800_000 }],
  ['on a real network', { chainId: 8453 }],
  ['another shop’s code', { agreed: (a) => ({ ...a, code: CODE.replace('T-1', 'T-2') }) }],
  ['a worse rate', { agreed: (a) => ({ ...a, rate: { ...a.rate, perDollar: 80n * E18 } }) }],
  ['another bill', { agreed: (a) => ({ ...a, parts: { ...a.parts, bill: 45_001n } }) }],
])('signs nothing where the service wants %s', async (_, lie) => {
  const s = service(lie);
  await expect(s.pay()).rejects.toThrow(/Nothing was signed|from another wallet/);
  expect(s.sign).not.toHaveBeenCalled();
  expect(s.signatures).toEqual([]);
});

it('signs nothing while payments from the wallet are stopped', async () => {
  const s = service({ off: true });
  await expect(s.pay()).rejects.toThrow(/You stopped payments/);
  expect(s.sign).not.toHaveBeenCalled();
});

// Catches: "nothing was paid" where nobody knows it, after which somebody pays twice.
it('doesn’t call it a no when the answer to the signature is lost', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  const s = service({ lost: true }),
    done = s.pay();
  await vi.runAllTimersAsync();
  await expect(done).resolves.toBeUndefined();
  vi.useRealTimers();
});
