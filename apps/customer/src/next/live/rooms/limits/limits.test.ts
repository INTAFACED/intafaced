import { expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../../shared/api';
import { transactionOf } from '../../../ui/glass/what-for.tsx';
import { passedOf } from '../../money/lists.ts';
import { OFF, wardSays } from '../../pay/limit-says.ts';
import { createLimits, NOT_NOW, sentOf, signedOf } from './index.ts';

const AT = '2026-12-31T04:00:00.000Z',
  TX = `0x${'ab'.repeat(32)}`,
  WALLET = `0x${'11'.repeat(20)}`;
const receipt = (more: object = {}) => ({
  id: 'people-pay/payment:1:1',
  room: 'people-pay',
  wallet: WALLET,
  amount: '12.5',
  to: `0x${'22'.repeat(20)}`,
  nonce: `0x${'33'.repeat(32)}`,
  validFrom: null,
  diesAt: AT,
  what: { kind: 'person', title: 'Dinner', payee: 'sam' },
  state: 'arrived',
  why: null,
  fact: { id: `84532:${TX}:7`, at: AT, amount: '12.5' },
  takenAt: AT,
  refunded: '0',
  refundedBy: [],
  isRefund: false,
  ...more,
});
/** An app that can do this much. Whatever else is asked of it fails. */
function only(one: Pick<ApiClient, 'scopedRest'>): ApiClient;
function only(one: unknown): unknown {
  return one;
}
type Answer = { ok: true; data: unknown } | { ok: false; reason: string; message: string; code?: string };
/** The room with a service that answers just that. `settle` waits until every read has its answer. */
function room(answers: Record<string, Answer>) {
  const asked: unknown[][] = [],
    running: Promise<void>[] = [],
    kept = new Map<string, { data: unknown; failure: unknown; at: number }>(),
    scopedRest = vi.fn((...of: unknown[]) => {
      asked.push(of);
      return Promise.resolve(answers[String(of[1])] ?? { ok: false, reason: 'down', message: '' });
    });
  const read = (key: string, fetch: (signal: AbortSignal) => Promise<Answer>) => {
    if (!kept.has(key)) {
      kept.set(key, { data: null, failure: null, at: 0 });
      running.push(
        fetch(new AbortController().signal).then(
          (one) => void kept.set(key, one.ok ? { data: one.data, failure: null, at: 5 } : { data: null, failure: one, at: 0 }),
        ),
      );
    }
    return { read: () => kept.get(key)!, watch: () => () => undefined };
  };
  const engine = createLimits({
    api: () => only({ scopedRest: scopedRest as ApiClient['scopedRest'] }),
    userId: { read: () => 'me', watch: () => () => undefined },
    read: read as never,
    again: vi.fn(),
  });
  return { engine, asked, settle: () => Promise.all(running) };
}
const ward = {
  off: false,
  offSince: null,
  day: '1000',
  most: '1000',
  used: '700',
  left: '50',
  frees: [{ from: AT, amount: '700' }],
  next: null,
};

// Catches: "$300 can still leave" worked out here, while $250 is kept free for tonight and the service refuses $51.
it('says how much can leave as the service decides it, and shows only what hasn’t left', async () => {
  const later = receipt({ id: 'get-paid/2', state: 'later', validFrom: '2027-01-31T04:00:00.000Z', fact: null });
  const { engine, settle } = room({ '/v1/open': { ok: true, data: { ward, open: [receipt(), later], signed: [], sending: [] } } });
  engine.ward.read();
  await settle();
  expect(engine.ward.read()).toMatchObject({ is: 'known', value: { day: '1000', wentOut: '700', left: '50', offSince: null } });
  expect(engine.open.read()).toMatchObject({ value: [{ id: 'get-paid/2', state: 'later', from: Date.parse('2027-01-31T04:00:00.000Z') }] });
});

// Catches: "nothing can still go" about money that somebody else can hand in.
it('shows what the wallet signed and no part of the app promised: to whom, how much and until when', () => {
  const one = { id: 'signed/1', wallet: WALLET, to: `0x${'22'.repeat(20)}`, amount: '700', validFrom: null, diesAt: AT, signedAt: AT },
    at = Date.parse(AT);
  expect(signedOf(one, at - 1)).toMatchObject({ kind: 'signed', payee: '0x2222…2222', amount: '700', state: 'on its way', until: at });
  expect(signedOf({ ...one, validFrom: AT }, at - 1)).toMatchObject({ state: 'later', from: at });
});

// Catches: a day that is used up while the page names nothing that uses it.
it('shows what the wallet sent and the network hasn’t shown, also where nobody wrote down to whom', async () => {
  const one = { id: 'sending/1', wallet: WALLET, to: `0x${'22'.repeat(20)}`, amount: '1000', askedAt: AT };
  expect(sentOf(one)).toMatchObject({ kind: 'sent', payee: '0x2222…2222', amount: '1000', state: 'on its way', from: null });
  expect(sentOf(one)).not.toHaveProperty('until');
  expect(sentOf({ ...one, to: null }).payee).toBeNull();
  const { engine, settle } = room({ '/v1/open': { ok: true, data: { ward, open: [], signed: [], sending: [one] } } });
  engine.open.read();
  await settle();
  expect(engine.open.read()).toMatchObject({ value: [{ id: 'sending/1', kind: 'sent' }] });
});

// Catches: a payment to an address that is refused with another figure than the one that goes, or only once it has been signed.
it('says before a payment to an address why it can’t go, and nothing where it can', () => {
  const at = Date.parse(AT) - 3_600_000;
  const open = { ...ward, left: '250', frees: [{ from: AT, amount: '50' }] };
  expect(wardSays(open, '250.01', at)).toMatch(/^Your limit lets \$250\.00 go now, and \$50\.00 more from .+\.$/);
  expect(wardSays({ ...open, left: '0', frees: [{ from: AT, amount: '500' }] }, '1', at)).toMatch(
    /^Your limit lets nothing more go now\. It lets \$500\.00 from .+\.$/,
  );
  // Catches: "it is $32.96" after "$967.04 go now", as if the limit became less, where $32.96 more comes free.
  const two = [
    { from: AT, amount: '22.75' },
    { from: new Date(Date.parse(AT) + 3_600_000).toISOString(), amount: '10.208' },
  ];
  expect(wardSays({ ...open, left: '967.042', frees: two }, '990', at)).toMatch(
    /^Your limit lets \$967\.04 go now, and \$22\.75 more from .+\. By .+ it is \$1,000\.00\.$/,
  );
  expect(wardSays({ ...open, left: '0', frees: two }, '990', at)).toMatch(/It lets \$22\.75 from .+\. By .+ it is \$32\.95\.$/);
  for (const much of ['250', null]) expect(wardSays(open, much, at)).toBeNull();
  expect(wardSays({ ...open, day: null, left: null, frees: [] }, '9000', at)).toBeNull();
  for (const much of ['1', null]) expect(wardSays({ ...open, offSince: AT }, much, at)).toBe(OFF);
});

// Catches: a dead end for a rent of $1,500, a raise that is offered where it wouldn't help, or one that waits already offered again.
it('says with the refusal from when a higher limit would let it go', () => {
  const at = Date.parse(AT),
    open = { ...ward, start: '1000', most: '5000', left: '1000', frees: [] },
    next = (day: string) => ({ ...open, next: { day, from: new Date(at + 86_400_000).toISOString() } });
  const asks = 'Your limit lets $1,000.00 go now. You can raise it to $5,000. That counts 24 hours after you ask.';
  expect(wardSays(open, '1500', at)).toBe(asks);
  expect(wardSays(open, '5000', at)).toBe(asks);
  expect(wardSays(next('2500'), '3000', at)).toBe(asks);
  expect(wardSays(next('5000'), '1500', at)).toMatch(/go now\. Your \$5,000 a day counts from tomorrow \d\d:\d\d\.$/);
  const none = 'Your limit lets $1,000.00 go now.';
  expect(wardSays(open, '5000.01', at)).toBe(none);
  // Nobody can raise it, or an older service answers.
  expect(wardSays({ ...open, most: '1000' }, '1500', at)).toBe(none);
  expect(wardSays({ ...open, start: undefined }, '1500', at)).toBe(none);
});

// Catches: a line of Activity that vanishes or says something else because svc-money doesn't answer.
it('says what a line was for, that nobody can say, or nothing where nobody ever paid through it', async () => {
  const of = async (answer: Answer, moved = '-12.5') => {
    const { engine, settle, asked } = room({ '/v1/for': answer });
    engine.whatFor(TX, moved).read();
    await settle();
    return { now: engine.whatFor(TX, moved).read(), asked };
  };
  const paid = await of({ ok: true, data: { paid: [receipt()], refundOf: [] } });
  expect(paid.now).toMatchObject({ value: { is: 'paid', of: { title: 'Dinner', payee: 'sam', refunded: '0' } } });
  expect(paid.asked[0]?.[3]).toMatchObject({ query: { transaction: TX } });
  expect((await of({ ok: false, reason: 'down', message: '' })).now).toMatchObject({ is: 'unknown', why: NOT_NOW });
  expect((await of({ ok: false, reason: 'down', message: '', code: 'edge.upstream_unwired' })).now).toMatchObject({ value: null });
  // Two payments in one transaction: the amount says which one it is, and where it can't, nobody guesses.
  const lunch = (amount: string) =>
    receipt({ id: 'people-pay/2', what: { kind: 'person', title: 'Lunch', payee: 'ada' }, fact: { id: `84532:${TX}:9`, at: AT, amount } });
  const both = (amount: string): Answer => ({ ok: true, data: { paid: [receipt(), lunch(amount)], refundOf: [] } });
  expect((await of(both('8'), '-8')).now).toMatchObject({ value: { of: { title: 'Lunch' } } });
  expect((await of(both('8'), '-3')).now).toMatchObject({ value: null });
  expect((await of(both('12.5'))).now).toMatchObject({ is: 'unknown', why: NOT_NOW });
  const refunded = receipt({ refunded: '5', refundedBy: [{ id: `84532:${TX}:3`, at: AT, amount: '5' }], fact: null });
  expect((await of({ ok: true, data: { paid: [], refundOf: [refunded] } }, '5')).now).toMatchObject({
    value: { is: 'refund', of: { title: 'Dinner' } },
  });
});
// Catches: a line whose name changes, so that nobody is asked any more what it was for.
it('finds the transaction in the name that Activity gives a line of the wallet', () => {
  const token = { address: WALLET, symbol: 'USDC', decimals: 6 };
  const transfer = { direction: 'out' as const, token, amount: '12500000', from: WALLET, to: `0x${'22'.repeat(20)}` };
  const row = {
    hash: TX.toUpperCase().replace('0X', '0x'),
    blockHeight: 1,
    timestamp: 1,
    status: 'success',
    transfers: [transfer],
    native: [],
  };
  const lines = passedOf(row as never, 'Base Sepolia', null, { has: new Set([WALLET]), name: 'USDC' });
  expect(lines.map(({ id }) => transactionOf(id))).toEqual([TX]);
  expect(['wallet:0xab:0', `wallet:${TX}:native:0`, 'spending:1'].map(transactionOf)).toEqual([null, null, null]);
});
it('says that it isn’t certain when no answer came to a press', async () => {
  const { engine } = room({ '/v1/off': { ok: false, reason: 'uncertain', message: '' } });
  expect(await engine.off()).toMatchObject({ words: expect.stringMatching(/isn’t confirmed/) });
});
