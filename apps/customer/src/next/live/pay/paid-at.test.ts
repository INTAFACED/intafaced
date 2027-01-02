// @vitest-environment happy-dom
/** Whose wallet a friend's name stands for, and what they have already: said before the yes, for every way to pay them, and only when it is so. */
import { emptyOverview, payment, repeats, toSign } from '@intafaced/personal-pay-contract/examples';
import type { Overview, Payment, Repeat, ToSign } from '@intafaced/personal-pay-contract';
import { afterEach, beforeEach, expect, it, test, vi } from 'vitest';
import type { ApiResult } from '../../../shared/api';
import type { PayDraft, PayReviewed } from '../../plug/pay';
import { cell } from '../cell';
import type { Reading } from '../services';
import { derive, type Store } from '../store';
import { createPay, type PayDeps } from './index';
import { endsOf, type PaidAt, type Sent } from './paid-at';

const at = (end: string): string => `0x${end.padStart(40, '7')}`,
  [OLD, NEW] = [at('9f3a'), at('77b1')],
  TOKEN = toSign(1).typedData.domain.verifyingContract,
  T0 = Date.parse(payment(1, 'to_sign').createdAt),
  MINUTE = 60_000,
  DAY = 1440 * MINUTE;
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: T0 + 1_000 }));
afterEach(() => void vi.useRealTimers());

const nina = { handle: 'nina', was: null, lastPaid: null };
const hash = (n: number): string => `0x${String(n).repeat(64)}`;
const box = <T>(first: T) => {
  const c = cell<T>({ is: 'known', value: first, at: 0 });
  return { read: c.read, watch: c.watch, set: (value: T) => c.set({ is: 'known', value, at: 0 }) };
};
const is = <T>(value: T): Store<T> => ({ read: () => value, watch: () => () => undefined });
const ask = (more: Partial<Payment> = {}) =>
    payment(20, 'asked', { kind: 'ask', can: ['pay', 'decline'], createdAt: new Date(T0).toISOString(), ...more }),
  share = ask({ kind: 'share', bill: { id: payment(30, 'asked').id, title: 'Dinner' } }),
  each = repeats[0]!;
const word = (to: string, amount: string, more: Record<string, string> = {}): ToSign => {
  const one = toSign(1);
  return {
    ...one,
    typedData: { ...one.typedData, message: { ...one.typedData.message, to, value: String(Number(amount) * 1e6), ...more } },
  };
};
/** Every way to pay a friend. */
const WAYS = {
  'by name': { do: 'pay', to: nina, amount: '20', opened: 7 },
  'a request': { do: 'answer', item: ask().id },
  'a share of a bill': { do: 'answer', item: share.id },
  'a repeat': { do: 'repeat', to: nina, amount: '10', every: 'week', times: 3, opened: 7 },
} as const satisfies Record<string, PayDraft>;
type Way = keyof typeof WAYS;

function stand({
  way = 'by name' as Way,
  wallet = NEW,
  list = {} as Partial<Overview>,
  rows = [] as readonly PaidAt[],
  sent = [] as readonly Sent[],
} = {}) {
  const live = {
      wallet,
      sent: sent as readonly Sent[] | null,
      list: { ...emptyOverview, toAnswer: way === 'a request' ? [ask()] : way === 'a share of a bill' ? [share] : [], ...list },
    },
    paidAt = box(rows),
    signed = vi.fn<PayDeps['sign']>(async () => ({ status: 'signed' as const, signature: `0x${'11'.repeat(65)}` }));
  const answer = (path: string, body: Record<string, unknown>): unknown => {
    if (path === '/v1/overview' || path.endsWith('/pressed')) return live.list;
    if (path === '/v1/sends')
      return { payment: payment(1, 'to_sign', { id: body['id'] as string }), paidTo: live.wallet, toSign: [word(live.wallet, '20')] };
    if (path.endsWith('/words')) {
      const one = way === 'a request' ? ask() : share;
      return {
        payment: one,
        paidTo: live.wallet,
        toSign: [word(live.wallet, '20', { validBefore: String(Date.parse(one.payBefore) / 1000) })],
      };
    }
    if (path === '/v1/repeats')
      return {
        repeat: { ...each, id: body['id'] as string },
        paidTo: live.wallet,
        toSign: each.payments.map((p, i) =>
          word(live.wallet, '10', {
            validAfter: String(Date.parse(p.startsAt) / 1000 - 1),
            validBefore: String(Date.parse(p.payment.payBefore) / 1000),
            nonce: hash(i + 1),
          }),
        ),
      };
    if (path.endsWith('/sign'))
      return path.startsWith('/v1/repeats')
        ? { ...repeats[1]!, id: path.split('/')[3]! }
        : payment(1, 'sending', { id: path.split('/')[3]! });
    return null;
  };
  const api = {
    scopedRest: async (
      _: string,
      path: string,
      __: unknown,
      opts: { body?: Record<string, unknown> } = {},
    ): Promise<ApiResult<unknown>> => {
      const data = answer(path, opts.body ?? {});
      return data ? { ok: true, data } : { ok: false, reason: 'error', message: '', code: 'personal_pay.not_found' };
    },
  };
  const pay = createPay({
    api: () => api as never,
    userId: is<string | null>('sam'),
    address: is<string | null>('0x1111111111111111111111111111111111111111'),
    sign: signed,
    asksThem: () => false,
    read: <T>(key: string) =>
      derive((): Reading<T> => ({ data: (key === 'next-people-pay:sam' ? live.list : null) as T | null, failure: null, at: 1 })),
    again: () => undefined,
    secrets: box({}),
    waits: box([]),
    made: box([]),
    paidAt,
    sent: async ({ token }) => {
      if (live.sent === null) throw new Error('TEST: no answer');
      return token === TOKEN ? live.sent : [];
    },
    runs: is(true),
    wait: async () => undefined,
  } satisfies PayDeps);
  return { pay, live, paidAt, signed, draft: WAYS[way] as PayDraft };
}
const look = async (s: ReturnType<typeof stand>): Promise<PayReviewed> => {
  const r = await s.pay.review(s.draft);
  if ('refused' in r) throw new Error(`${r.refused}: ${r.words}`);
  return r;
};
const row = (to: string, more: Partial<PaidAt> = {}): PaidAt => ({ id: 'before', who: 'nina', to, at: T0 - DAY, came: true, ...more });
const gone = (to: string, when: number, amount = '20', n = 5): Sent => ({ hash: hash(n), at: when, to, amount });
const arrived = (n: number, more: Partial<Payment> = {}) =>
  payment(n, 'paid', { transaction: { hash: hash(n), url: null }, createdAt: new Date(T0 - DAY).toISOString(), ...more });

test.each(Object.keys(WAYS) as Way[])(
  'a wallet that isn’t the one of last time is named before the yes, and can still be paid: %s',
  async (way) => {
    const s = stand({ way, rows: [row(OLD)] }),
      r = await look(s);
    expect(r.otherWallet).toEqual({ was: '9f3a', is: '77b1' });
    // What is named is what the wallet signs, each time of a repeat.
    expect(await s.pay.send(r, [])).toMatchObject({ result: 'accepted' });
    const pays = s.signed.mock.calls.map(([one]) => (one as { typedData?: { message: Record<string, unknown> } }).typedData?.message['to']);
    expect(pays).toEqual(Array(way === 'a repeat' ? 3 : 1).fill(NEW));
    // The same wallet, and the first payment of all, say nothing.
    for (const rows of [[row(NEW)], [], [row(OLD, { who: 'kim' })], [{ id: 'before', who: 'nina', to: OLD, at: T0 - DAY }]])
      expect(await look(stand({ way, rows }))).not.toHaveProperty('otherWallet');
  },
);

// Catches: the wallet of last time taken from the very service that says the one of today.
it('remembers what was signed here once it arrived, whatever the service says later', async () => {
  const s = stand({ wallet: OLD }),
    first = await look(s);
  await s.pay.send(first, []);
  // On its way it isn't a payment that reached them.
  s.live.wallet = NEW;
  s.live.list = { ...emptyOverview, sent: [payment(1, 'sending', { id: first.id })] };
  const next = { ...s, draft: { ...WAYS['by name'], opened: 8 } as PayDraft };
  expect(await look(next)).not.toHaveProperty('otherWallet');
  s.live.list = { ...emptyOverview, sent: [payment(1, 'paid', { id: first.id })] };
  expect((await look(next)).otherWallet).toEqual({ was: '9f3a', is: '77b1' });
  for (const sent of [
    [],
    [payment(1, 'missed', { id: first.id })],
    [payment(1, 'paid', { id: first.id, to: { ...payment(1, 'paid').to, handle: 'kim' } })],
  ]) {
    s.live.list = { ...emptyOverview, sent };
    expect((await look(next)).otherWallet).toEqual({ was: '9f3a', is: '77b1' });
  }
});
it('knows it on another device by the network’s own list, and after a payment from there says which one this device knows', async () => {
  const list = { sent: [arrived(5)] };
  expect((await look(stand({ list, sent: [gone(OLD, T0 - DAY)] }))).otherWallet).toEqual({ was: '9f3a', is: '77b1' });
  expect(await look(stand({ list, sent: [gone(NEW, T0 - DAY)] }))).not.toHaveProperty('otherWallet');
  // A transfer that the service doesn't call a payment to them says nothing about their wallet.
  expect(await look(stand({ list, sent: [gone(OLD, T0 - DAY, '20', 6)] }))).not.toHaveProperty('otherWallet');
  const since = stand({ list, rows: [row(OLD, { at: T0 - 2 * DAY })], sent: [gone(NEW, T0 - DAY)] });
  expect((await look(since)).otherWallet).toEqual({ was: '9f3a', is: '77b1', here: true });
});
it('follows a friend who is called something else now, and never takes another person for them', async () => {
  const s = stand({ rows: [row(OLD, { who: 'nina_old' })] });
  for (const [to, says] of [
    [{ ...nina, was: 'nina_old' }, true],
    [nina, false],
    [{ ...nina, was: 'nina_old', other: true, saw: 'x' }, false],
  ] as const) {
    const r = await s.pay.review({ ...WAYS['by name'], to });
    expect('otherWallet' in r).toBe(says);
  }
});
// Catches: two addresses that are made to look alike shown with the same end.
it('shows as much of both ends as tells them apart', () => {
  expect(endsOf(at('1239f3a'), at('4569F3a'))).toEqual({ was: '239f3a', is: '569f3a' });
});

test.each(['a request', 'a share of a bill'] as const)(
  'what reached them since they asked is said, and pays nothing by itself: %s',
  async (way) => {
    const s = stand({ way, sent: [gone(NEW, T0 + MINUTE, '20.5')] }),
      r = await look(s);
    expect(r.sentAlready).toEqual({ amount: '20.5', at: T0 + MINUTE });
    const now = s.pay.items.read();
    expect('value' in now && now.value[0]).toMatchObject({ state: 'asked', may: ['yes', 'no', 'no for good'] });
    expect(await s.pay.send(r, [])).toMatchObject({ result: 'accepted' });
    // Too little, before they asked, or to somebody else.
    for (const one of [gone(NEW, T0 + MINUTE, '19.999999'), gone(NEW, T0 - 1, '20'), gone(OLD, T0 + MINUTE)])
      expect(await look(stand({ way, sent: [one] }))).not.toHaveProperty('sentAlready');
    // At the wallet they had before, it is theirs all the same.
    expect(await look(stand({ way, rows: [row(OLD)], sent: [gone(OLD, T0 + MINUTE)] }))).toHaveProperty('sentAlready');
  },
);
// Catches: the payment of another request, or this week's time of a repeat, told as if it had paid this one.
it('counts nothing that paid for something else, and only for a request', async () => {
  const sent = [gone(NEW, T0 + MINUTE)],
    other = { toAnswer: [ask()], sent: [arrived(5, { kind: 'ask' })] },
    week: Repeat = {
      ...repeats[1]!,
      payments: repeats[1]!.payments.map((p, i) =>
        i ? p : { ...p, payment: { ...p.payment, transaction: { hash: hash(5), url: null } } },
      ),
    };
  expect(await look(stand({ way: 'a request', sent, list: other }))).not.toHaveProperty('sentAlready');
  expect(await look(stand({ way: 'a request', sent, list: { repeats: [week] } }))).not.toHaveProperty('sentAlready');
  expect(await look(stand({ sent }))).not.toHaveProperty('sentAlready');
  // One by name counts, and is said once: while the review shows it as just arrived, this line is silent.
  for (const [ago, twice] of [
    [0, false],
    [DAY, true],
  ] as const) {
    const list = { toAnswer: [ask()], sent: [arrived(5, { createdAt: new Date(T0 - ago).toISOString(), amount: '20' })] },
      r = await look(stand({ way: 'a request', sent, list }));
    expect([r.open.length > 0, 'sentAlready' in r]).toEqual([!twice, twice]);
  }
});
it('a list that doesn’t answer holds up no payment', async () => {
  const s = stand({ way: 'a request', rows: [row(OLD)] });
  s.live.sent = null;
  const r = await look(s);
  expect(r).not.toHaveProperty('sentAlready');
  expect(r.otherWallet).toEqual({ was: '9f3a', is: '77b1' });
});
