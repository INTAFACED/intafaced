import { expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../../shared/api';
import { createLimits, NOT_NOW } from './index.ts';

const AT = '2026-12-31T04:00:00.000Z',
  TX = `0x${'ab'.repeat(32)}`,
  LINE = `84532:${TX}/7`,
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
  const { engine, settle } = room({ '/v1/open': { ok: true, data: { ward, open: [receipt(), later] } } });
  engine.ward.read();
  await settle();
  expect(engine.ward.read()).toMatchObject({ is: 'known', value: { day: '1000', wentOut: '700', left: '50', offSince: null } });
  expect(engine.open.read()).toMatchObject({ value: [{ id: 'get-paid/2', state: 'later', from: Date.parse('2027-01-31T04:00:00.000Z') }] });
});

// Catches: a line of Activity that vanishes or says something else because svc-money doesn't answer.
it('says what a line was for, that nobody can say, or nothing where nobody ever paid through it', async () => {
  const of = async (answer: Answer) => {
    const { engine, settle, asked } = room({ '/v1/for': answer });
    engine.whatFor(LINE).read();
    await settle();
    return { now: engine.whatFor(LINE).read(), asked };
  };
  const paid = await of({ ok: true, data: { paid: receipt(), refundOf: null } });
  expect(paid.now).toMatchObject({ value: { is: 'paid', of: { title: 'Dinner', payee: 'sam', refunded: '0' } } });
  expect(paid.asked[0]?.[3]).toMatchObject({ query: { transfer: `84532:${TX}:7` } });
  expect((await of({ ok: false, reason: 'down', message: '' })).now).toMatchObject({ is: 'unknown', why: NOT_NOW });
  expect((await of({ ok: false, reason: 'down', message: '', code: 'edge.upstream_unwired' })).now).toMatchObject({ value: null });
});
it('says that it isn’t certain when no answer came to a press', async () => {
  const { engine } = room({ '/v1/off': { ok: false, reason: 'uncertain', message: '' } });
  expect(await engine.off()).toMatchObject({ words: expect.stringMatching(/isn’t certain/) });
});
