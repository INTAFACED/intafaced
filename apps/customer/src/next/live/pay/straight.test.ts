/** What a wallet signs where the dollars go straight to the partner that pays the shop, with the service in between telling every lie it can. */
import { NO_GUARD, placeTypedData, straightTypedData, type StraightPlace, type TypedData } from '@intafaced/personal-pay-vault';
import { keccak256, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { expect, it, vi } from 'vitest';
import type { ZodType } from 'zod';
import type { ApiClient } from '../../../shared/api';
import type { CheckoutDeps } from '../rooms/checkout-deps.ts';
import { bankPay } from '../rooms/pay/bank.ts';
import type { BankPlan } from '../../plug/rooms/bank.ts';
import type { SpendDeps } from './spend';

const hex = (byte: string) => `0x${byte.repeat(20)}` as const,
  [ME, TOKEN, GIVEN, OTHER] = [hex('11'), hex('22'), hex('33'), hex('44')],
  ID = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11',
  partner = privateKeyToAccount(keccak256(toHex('intafaced/pretend-partner/gives-addresses'))),
  stranger = privateKeyToAccount(generatePrivateKey()),
  PLAN: BankPlan = {
    ...{ payee: 'p', debit: '243', currency: 'IDR', fee: '0', minor: '45000', id: ID },
    ...{ source: 'new', cadence: 'once', times: '1', firstMs: 'now', shopCode: 'the code' },
  };
const partial = <T>(some: Partial<T>): T => some as T;
const plain = ({ types, message, ...rest }: TypedData) => {
  const { EIP712Domain: _, ...own } = types;
  return { ...rest, types: own, message };
};
interface Lie {
  /** What the partner gave its address for. */
  given?: Partial<StraightPlace>;
  by?: typeof partner;
  /** What the wallet is asked to sign. */
  signs?: Partial<StraightPlace>;
  agreed?: string;
  message?: Record<string, string>;
  before?: number;
  ours?: string;
  guard?: string;
  /** The service says nothing of an address, or of one that nobody read about. */
  silent?: boolean;
  read?: boolean;
  savings?: boolean;
}
async function service(lie: Lie = {}) {
  const now = Math.floor(Date.now() / 1000),
    place: StraightPlace = {
      ...{ chainId: 31337, token: TOKEN, payment: ID, from: ME, to: GIVEN },
      ...{ amount: 2_430_000n, until: BigInt(now + 600) },
    },
    agreed = JSON.stringify({ code: 'the code', currency: 'IDR', minor: '45000', debit: '243', ours: '0' }),
    signature = await (lie.by ?? partner).signTypedData(plain(placeTypedData({ ...place, ...lie.given }))),
    typed = straightTypedData(
      { name: 'USD Coin', version: '2', chainId: 31337, verifyingContract: TOKEN },
      { ...place, ...lie.signs },
      lie.agreed ?? agreed,
      BigInt(now + (lie.before ?? 120)),
    ),
    spend = {
      ...{ id: ID, way: 'shop', state: 'to_sign', final: false, amount: '2.43', payee: 'Kopi Satu', title: 'Rp 45,000', agreed },
      ...{ no: null, signBefore: null, until: null, refunded: '0', refunds: [], transaction: null, createdAt: new Date().toISOString() },
    },
    scheduled: unknown[] = [],
    handed: unknown[] = [];
  const call = vi.fn(async ({ path }: { path: string }, input: unknown) => {
      if (path === 'bankPay.schedule') scheduled.push(input);
      return { ok: true, data: { stage: handed.length ? 'submitting' : 'waiting' } };
    }),
    scopedRest = vi.fn(async (module: string, path: string, schema: ZodType, { body }: { body?: unknown } = {}) => {
      if (module === 'money') return { ok: true, data: { ward: { offSince: null, left: null, frees: [] } } };
      if (!path.endsWith('/words')) {
        handed.push(body);
        return { ok: true, data: schema.parse({ ...spend, state: 'sending' }) };
      }
      const terms = {
        ...{ chainId: 31337, token: TOKEN, partner: lie.signs?.to ?? GIVEN, guard: lie.guard ?? NO_GUARD, ours: lie.ours ?? '0' },
        until: String(lie.signs?.until ?? place.until),
        ...(lie.silent ? {} : { straight: signature }),
      };
      return {
        ok: true,
        data: schema.parse({ spend, toSign: [{ id: ID, typedData: { ...typed, message: { ...typed.message, ...lie.message } } }], terms }),
      };
    }),
    sign = vi.fn<SpendDeps['sign']>(async () => ({ status: 'signed', signature: `0x${'1'.repeat(130)}` })),
    still = <T>(value: T) => ({ read: () => value, watch: () => () => undefined }),
    bank = bankPay(
      partial<CheckoutDeps & SpendDeps>({
        ...{ api: () => partial<ApiClient>({ call: call as never, scopedRest: scopedRest as never }), userId: still<string | null>('ada') },
        ...{ address: still<string | null>(ME), sign, moved: () => undefined, alone: async (_, work) => ({ done: await work() }) },
      }),
    ),
    pay = () =>
      bank.fromWallet(PLAN, {
        ...{ shop: 'Kopi Satu', ours: '0', partner: hex('99') },
        ...(lie.read === false ? {} : { straight: true as const }),
        ...(lie.savings ? { savings: '1' } : {}),
      });
  return { pay, sign, scheduled, handed };
}

it('signs one transfer of the exact amount to the address that the partner signed, once', async () => {
  const s = await service();
  await s.pay();
  // The address is made for one wallet, so the bank hears which, and hears the same one when it goes on.
  await vi.waitFor(() => expect(s.scheduled).toHaveLength(2));
  for (const one of s.scheduled) expect(one).toMatchObject({ id: ID, from: 'wallet', payer: ME });
  expect(s.sign).toHaveBeenCalledTimes(1);
  expect(s.sign.mock.calls[0]![0]).toMatchObject({
    typedData: { primaryType: 'TransferWithAuthorization', message: { to: expect.stringMatching(new RegExp(GIVEN, 'i')) } },
  });
  expect(s.handed).toHaveLength(1);
});

// Catches: dollars that go to somebody else's address for good, because whoever stands between the partner and the wallet named another one.
it.each<[string, Lie]>([
  ['an address that nobody we know signed', { by: stranger }],
  ['another address than the partner signed', { signs: { to: OTHER } }],
  ['an address for another payment', { given: { payment: '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a12' } }],
  ['an address for another wallet', { given: { from: OTHER } }],
  ['an address for another amount', { given: { amount: 2_430_001n } }],
  ['an address with another end', { given: { until: 1_900_000_000n } }],
  ['another amount', { signs: { amount: 2_430_001n } }],
  ['the dollars of another wallet', { message: { from: OTHER } }],
  ['a transfer to somebody else under the same words', { message: { to: OTHER } }],
  ['a number of its own', { message: { nonce: `0x${'5'.repeat(64)}` } }],
  ['a text that nobody read', { agreed: 'something else' }],
  ['a transfer that lives longer than the address', { before: 700 }],
  ['a transfer that waits', { message: { validAfter: '5' } }],
  ['a part for us', { ours: '0.01' }],
  ['a contract in between', { guard: OTHER }],
  ['no address at all, where the page said there is one', { silent: true }],
  ['an address where the page said that our contract keeps the dollars', { read: false }],
  ['a part out of savings', { savings: true }],
])('signs nothing where the service wants %s', async (_, lie) => {
  const s = await service(lie);
  await expect(s.pay()).rejects.toThrow(/Nothing was signed|from a different wallet/);
  expect(s.sign).not.toHaveBeenCalled();
  expect(s.handed).toEqual([]);
});
