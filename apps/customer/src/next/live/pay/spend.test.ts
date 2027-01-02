import type { ABROAD_PAY } from '@intafaced/personal-pay-contract';
import {
  fromSavingsTypedData,
  NO_GUARD,
  payOnceAddress,
  payTogetherAddress,
  purposeOf,
  sharesTypedData,
  spendId,
  spendTypedData,
  type SpendTerms,
  type TypedData,
} from '@intafaced/personal-pay-vault';
import { agreedText, partsOf, priceAbroad, totalOf, type Agreed } from '@intafaced/rail-kit';
import { expect, it, vi } from 'vitest';
import type { z } from 'zod';
import type { AbroadPrice } from '@intafaced/personal-pay-contract';
import type { ApiClient } from '../../../shared/api';
import { abroadPay } from '../rooms/pay/abroad';
import { leaveAsked } from './asked';
import type { SpendDeps } from './spend';

const hex = (byte: string) => `0x${byte.repeat(20)}` as const,
  [ME, TOKEN, PARTNER, OTHER, POOL] = [hex('11'), hex('22'), hex('33'), hex('44'), hex('55')],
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
  /** The line is gone before the words to sign came. */
  gone?: boolean;
  off?: boolean;
  /** They brought the wallet that is open, and haven't connected it yet. */
  brought?: boolean;
  /** What happens while the shop's first answer is on its way. */
  meanwhile?: () => void;
  /** The part out of savings that the page showed. */
  read?: string;
  /** The one that the service answers with, and what it wants signed for it. */
  part?: {
    amount?: bigint;
    payment?: `0x${string}`;
    person?: `0x${string}`;
    spender?: `0x${string}`;
    pool?: `0x${string}`;
    lastsMs?: number;
  };
}
function service(lie: Lie = {}) {
  const mine = lie.part,
    pay0 = payOnceAddress(TOKEN),
    guard = mine ? payTogetherAddress(pay0) : NO_GUARD,
    at = Date.now(),
    parts = partsOf({ amount: '450', charge: null, asksTip: false })!,
    quote = (source: string) => ({ source, origin: source, perDollar: 90n * E18, at }),
    rate = { perDollar: 90n * E18, at, from: [quote('a'), quote('b')] },
    cost = priceAbroad(totalOf(parts), rate.perDollar),
    agreed = { code: CODE, shop: 'Dosa Ek', currency: 'INR', parts, rate, price: cost } as const,
    text = agreedText(lie.agreed?.(agreed) ?? agreed),
    until = BigInt(Math.floor(at / 1000)) + 1_800n,
    terms: SpendTerms = {
      ...{ payer: ME, partner: PARTNER, guard, amount: cost.amount, ours: cost.ours, purpose: purposeOf(ID, text), until },
      ...lie.terms?.({ payer: ME, partner: PARTNER, guard, ...cost, purpose: purposeOf(ID, text), until }),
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
      ...(lie.part && { fromSavings: '2' }),
      ...{ id: ID, way: 'shop-in', state: 'to_sign', final: false, amount: sum(cost.amount), payee: 'Dosa Ek', title: 'INR 450.00' },
      ...{ agreed: text, no: null, signBefore: null, until: null, refunded: '0', refunds: [], transaction: null },
      createdAt: new Date(at).toISOString(),
    },
    asText = (data: TypedData) => ({
      ...data,
      message: Object.fromEntries(Object.entries(data.message).map(([name, value]) => [name, String(value)])),
    }),
    together = payTogetherAddress(pay0),
    number = spendId({ chainId: domain.chainId, pay: pay0 }, terms),
    beside = mine && {
      part: asText(
        fromSavingsTypedData(
          { chainId: domain.chainId, together },
          {
            ...{ payment: mine.payment ?? number, person: mine.person ?? ME },
            from: { pool: POOL, amount: mine.amount ?? 2_000_000n, mostShares: 2_000_000n },
          },
        ),
      ),
      shares: asText(
        sharesTypedData(
          { name: 'Pool', version: '1', chainId: domain.chainId, verifyingContract: mine.pool ?? POOL },
          {
            ...{ person: ME, together: mine.spender ?? together, nonce: 0n },
            deadline: BigInt(Math.floor((at + (mine.lastsMs ?? 120_000)) / 1000)),
          },
        ),
      ),
    },
    bodies: Body[] = [],
    signatures: unknown[] = [],
    asked: unknown[] = [],
    connect = vi.fn(async () => ({ ok: true as const }));
  const scopedRest = vi.fn(async (module: string, path: string, schema: z.ZodType, { body }: { body?: unknown } = {}) => {
    const ok = (data: unknown) => ({ ok: true as const, data: module === 'money' ? data : schema.parse(data) });
    if (module === 'money') return ok({ ward: { offSince: lie.off ? '2027-01-01T00:00:00Z' : null, left: null, frees: [] } });
    if (path === '/v1/abroad/payments') {
      bodies.push(body as Body);
      lie.meanwhile?.();
      return ok({ id: ID });
    }
    if (path.endsWith('/words')) {
      if (lie.gone) return { ok: false as const, reason: 'uncertain', message: 'It may have gone through.' };
      asked.push(body);
      if (lie.brought && !connect.mock.calls.length)
        return { ok: false as const, reason: 'error', message: '', code: 'personal_pay.not_your_wallet' };
      const toSign = [{ id: ID, typedData: { ...typed, message: lie.signed?.(plain) ?? plain } }],
        said = { chainId: 31337, token: TOKEN, partner: PARTNER, guard: terms.guard, ours: sum(cost.ours), until: String(until) };
      return signatures.length
        ? ok({ spend: { ...spend, state: 'sending' }, toSign: [], terms: null })
        : ok({ spend, toSign, terms: said, ...(beside && { savings: beside }) });
    }
    signatures.push(body);
    return lie.lost ? { ok: false as const, reason: 'invalid_response', message: '' } : ok({ ...spend, state: 'sending' });
  });
  const sign = vi.fn<SpendDeps['sign']>(async () => ({ status: 'signed', signature: `0x${'1'.repeat(130)}` })),
    user = { read: () => 'ada' as string | null, watch: () => () => undefined },
    address = { read: () => ME as string | null, watch: () => () => undefined };
  let works = false;
  const abroad = abroadPay({
      ...{
        api: () => partial<ApiClient>({ scopedRest: scopedRest as never }),
        userId: user,
        address,
        sign,
        moved: () => undefined,
        connect,
      },
      brought: { read: () => (lie.brought ? 'MetaMask' : null), watch: () => () => undefined },
      // As the browser does it: a second one meanwhile is turned away.
      alone: async (_, work) => {
        if (works) return null;
        works = true;
        try {
          return { done: await work() };
        } finally {
          works = false;
        }
      },
    }),
    pay = () => abroad.pay(ID, { code: CODE, shop: lie.shown ?? 'Dosa Ek', savings: lie.read }, price);
  return { pay, sign, bodies, signatures, asked, connect };
}

// Catches: a shop that asks for the wallet we made while MetaMask is open, or one that can't be paid before some other page connected MetaMask.
it('pays a shop from a wallet they brought, and connects that one the first time', async () => {
  const s = service({ brought: true });
  await s.pay();
  expect(s.asked).toEqual([{ from: ME }, { from: ME }]);
  expect(s.connect.mock.calls).toEqual([[ME]]);
  expect(s.sign).toHaveBeenCalledTimes(1);
  expect(s.signatures).toHaveLength(1);
});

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
  ['from a different wallet', { signed: (m) => ({ ...m, from: OTHER }) }],
  ['a number of its own', { signed: (m) => ({ ...m, nonce: `0x${'5'.repeat(64)}` }) }],
  ['for two days', { lastsMs: 172_800_000 }],
  ['on a real network', { chainId: 8453 }],
  ['another shop’s code', { agreed: (a) => ({ ...a, code: CODE.replace('T-1', 'T-2') }) }],
  ['a worse rate', { agreed: (a) => ({ ...a, rate: { ...a.rate, perDollar: 80n * E18 } }) }],
  ['another bill', { agreed: (a) => ({ ...a, parts: { ...a.parts, bill: 45_001n } }) }],
])('signs nothing where the service wants %s', async (_, lie) => {
  const s = service(lie);
  await expect(s.pay()).rejects.toThrow(/Nothing was signed|from a different wallet/);
  expect(s.sign).not.toHaveBeenCalled();
  expect(s.signatures).toEqual([]);
});

it('signs the payment, the part out of savings and the permission with one yes, and hands all of it in together', async () => {
  const s = service({ read: '2', part: {} });
  await s.pay();
  expect(s.sign).toHaveBeenCalledTimes(3);
  const signature = `0x${'1'.repeat(130)}`;
  expect(s.signatures).toEqual([{ signature, savings: { part: signature, shares: signature } }]);
});

// Catches: a wallet that lets more out of somebody's savings than they read, or to somebody else.
it.each<[string, Lie]>([
  ['savings that nobody read of', { part: {} }],
  ['nothing of the savings they read', { read: '2' }],
  ['another part than they read', { read: '1.5', part: {} }],
  ['more out of savings', { read: '2', part: { amount: 2_000_001n } }],
  ['it for another payment', { read: '2', part: { payment: `0x${'5'.repeat(64)}` } }],
  ['another person’s savings', { read: '2', part: { person: OTHER } }],
  ['shares for somebody else', { read: '2', part: { spender: OTHER } }],
  ['a permission for the dollars', { read: '2', part: { pool: TOKEN } }],
  ['a permission for days', { read: '2', part: { lastsMs: 172_800_000 } }],
  ['it to go in without our contract', { read: '2', part: {}, terms: (t) => ({ ...t, guard: NO_GUARD }) }],
])('signs nothing where the service wants %s', async (_, lie) => {
  const s = service(lie);
  await expect(s.pay()).rejects.toThrow(/Nothing was signed/);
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

// Met at a till: "nothing was paid" and "it may have gone through" on one screen, before the wallet had signed anything.
it('says for sure that nothing was paid when the line drops before the wallet signs', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  const s = service({ gone: true }),
    done = expect(s.pay()).rejects.toThrow(/^Connection lost before your wallet signed\. Nothing was paid\./);
  await vi.runAllTimersAsync();
  await done;
  expect(s.sign).not.toHaveBeenCalled();
  vi.useRealTimers();
});
// Met at a till: "whether it signed or sent is not known" above the button to pay, though no signature had reached us.
it('says that nothing was paid when the wallet’s own answer is lost, and hands nothing in', async () => {
  const s = service();
  s.sign.mockResolvedValueOnce({ status: 'failed', reason: 'not_sent', message: 'whether it signed is not known', unanswered: true });
  await expect(s.pay()).rejects.toThrow(/^Your wallet’s answer never came\. Nothing was paid\./);
  expect(s.signatures).toEqual([]);
  await s.pay();
  expect(s.signatures).toHaveLength(1);
});
it('doesn’t say so once a signature was handed in, whatever happened to the answer', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout'] });
  const lie: Lie = { lost: true },
    s = service(lie),
    first = s.pay();
  await vi.runAllTimersAsync();
  await first;
  lie.gone = true;
  const again = expect(s.pay()).rejects.toThrow(/may have gone through/);
  await vi.runAllTimersAsync();
  await again;
  vi.useRealTimers();
});
// Catches: a shop that somebody walked away from, paid by a yes in MetaMask minutes later.
it('hands nothing in when they left before the wallet they brought said yes, and leaves our own one alone', async () => {
  for (const brought of [true, false]) {
    const s = service({ brought });
    s.sign.mockImplementationOnce(async () => (leaveAsked(), { status: 'signed', signature: `0x${'1'.repeat(130)}` }));
    if (brought) await expect(s.pay()).rejects.toThrow('You went back before it was signed. Nothing was sent.');
    else await s.pay();
    expect(s.signatures).toHaveLength(brought ? 0 : 1);
  }
});
it('asks the wallet they brought for nothing when they left before its question was there', async () => {
  const s = service({ brought: true, meanwhile: leaveAsked });
  await expect(s.pay()).rejects.toThrow('You went back before it was signed. Nothing was sent.');
  expect([s.sign.mock.calls.length, s.connect.mock.calls.length, s.signatures.length]).toEqual([0, 0, 0]);
});
it('takes the first press back too when a second one was turned away as busy', async () => {
  const s = service({ brought: true });
  s.sign.mockImplementationOnce(async () => {
    await expect(s.pay()).rejects.toThrow('busy');
    leaveAsked();
    return { status: 'signed', signature: `0x${'1'.repeat(130)}` };
  });
  await expect(s.pay()).rejects.toThrow('You went back before it was signed.');
  expect(s.signatures).toEqual([]);
});
