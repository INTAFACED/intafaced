import { describe, expect, it } from 'vitest';
import { callAs, createApiClient } from '../../shared/api';
import { ACADEMY_LEAVE_CERT_PATH } from '@intafaced/contracts/academy-leave-cert-path-procedures';
import {
  enrolReceipt,
  enrolmentsFor,
  leaveReceipt,
  readQuiz,
  readAttempts,
  readEnrolments,
  settleByReading,
  verifyCertificate,
} from './academy-flows';

const owner = '11111111-1111-4111-8111-111111111111';
const code = '0123456789abcdef0123456789abcdef';
const slug = 'foundations-01';

const quiz = {
  slug,
  kind: 'quiz',
  passMark: 3,
  timeLimitSeconds: 600,
  attemptLimit: 2,
  reviewMode: 'answers',
  questions: [
    {
      id: 'q1',
      prompt: 'What is a spot trade?',
      kind: 'single',
      points: 2,
      choices: [
        { id: 'a', text: 'Immediate delivery' },
        { id: 'b', text: 'A future date' },
      ],
    },
    {
      id: 'q2',
      prompt: 'What does a limit order set?',
      kind: 'single',
      points: 1,
      choices: [
        { id: 'a', text: 'A worst price' },
        { id: 'b', text: 'A volume' },
      ],
    },
  ],
};
const attempt = (score: number, at: string, over = {}) => ({
  slug,
  score,
  maxScore: 3,
  pass: score >= 3,
  submittedAt: at,
  hiddenUntil: null,
  ...over,
});

type Call = { method: string; url: URL; body: unknown; authorization: string | null };
type Reply = Response | Error | ((call: Call) => Response | Error);
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (data: unknown) => json(200, { result: { data } });
/** A tRPC refusal as svc-academy's error formatter sends it: the Academy code rides in `data.cause.code`. */

function harness(replies: Record<string, Reply[]>) {
  const calls: Call[] = [];
  const queue = new Map(Object.entries(replies).map(([key, list]) => [key, [...list]]));
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost');
    const call: Call = {
      method: init?.method ?? 'GET',
      url,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
      authorization: new Headers(init?.headers).get('authorization'),
    };
    calls.push(call);
    const procedure = url.pathname.split('/trpc/')[1] ?? '';
    const list = queue.get(procedure);
    const next = list && list.length > 1 ? list.shift() : list?.[0];
    if (!next) throw new Error(`no reply staged for ${procedure}`);
    const reply = typeof next === 'function' ? next(call) : next;
    if (reply instanceof Error) throw reply;
    return reply.clone();
  }) as typeof fetch;
  const api = createApiClient({ fetch: fetcher, token: () => 'tok' });
  const of = (procedure: string) => calls.filter((call) => call.url.pathname.endsWith(`/trpc/${procedure}`));
  return { api, calls, of };
}
const lostReply = () => new TypeError('network dropped');

describe('assessment reads', () => {
  it('asks assessment.get by lesson slug and keeps the published questions', async () => {
    const { api, of } = harness({ 'assessment.get': [ok(quiz)] });
    const result = await readQuiz(api, slug);
    expect(result.ok && result.data.questions).toHaveLength(2);
    const [call] = of('assessment.get');
    expect(call!.method).toBe('GET');
    expect(call!.url.pathname).toBe('/api/academy/trpc/assessment.get');
    expect(JSON.parse(call!.url.searchParams.get('input')!)).toEqual({ slug });
    expect(result.ok && result.data.timeLimitSeconds).toBe(600);
  });

  it('does not accept repeated question ids', async () => {
    const { api } = harness({ 'assessment.get': [ok({ ...quiz, questions: [quiz.questions[0], quiz.questions[0]] })] });
    expect((await readQuiz(api, slug)).ok).toBe(false);
  });

  it('turns a reply that does not match into a failed read, not a half-drawn quiz', async () => {
    const { api } = harness({ 'assessment.get': [ok({ ...quiz, slug: 'someone-elses' })] });
    const result = await readQuiz(api, slug);
    expect(result.ok).toBe(false);
  });

  it('reads attempts newest first as Academy sends them and rejects another lesson’s rows', async () => {
    const rows = [attempt(3, '2026-10-12T10:00:00.000Z'), attempt(1, '2026-10-11T10:00:00.000Z')];
    const { api } = harness({
      'assessment.attempts': [ok(rows), ok([...rows, attempt(2, '2026-10-10T10:00:00.000Z', { slug: 'other' })])],
    });
    const first = await readAttempts(api, slug);
    expect(first.ok && first.data.map((row) => row.score)).toEqual([3, 1]);
    expect((await readAttempts(api, slug)).ok).toBe(false);
  });
});

describe('public certificate check', () => {
  const found = { certId: 'foundations-v1', title: 'Foundations', grantedAt: '2026-10-10T08:00:00.000Z', status: 'valid' as const };

  it('calls certVerify with the code alone, shows the fields Academy returns and keeps a holder name only when sent', async () => {
    const { api, of } = harness({ certVerify: [ok(found), ok({ ...found, status: 'revoked', holderName: 'A. Learner' })] });
    const valid = await verifyCertificate(api, code);
    expect(valid.ok && valid.data).toEqual(found);
    const call = of('certVerify')[0]!;
    expect(call.method).toBe('GET');
    expect(JSON.parse(call.url.searchParams.get('input')!)).toEqual({ publicId: code });
    const revoked = await verifyCertificate(api, code);
    expect(revoked.ok && revoked.data).toMatchObject({ status: 'revoked', holderName: 'A. Learner' });
  });

  it('refuses a status or a date it does not know', async () => {
    const { api } = harness({ certVerify: [ok({ ...found, status: 'pending' }), ok({ ...found, grantedAt: 'yesterday' })] });
    expect((await verifyCertificate(api, code)).ok).toBe(false);
    expect((await verifyCertificate(api, code)).ok).toBe(false);
  });
});

describe('enrolments', () => {
  const row = (pathSlug: string, over = {}) => ({ userId: owner, pathSlug, enrolledAt: '2026-10-01T08:00:00.000Z', ...over });

  it('reads myEnrollments and rejects another account’s rows or the same programme twice', async () => {
    const { api, of } = harness({
      myEnrollments: [
        ok([row('foundations'), row('markets')]),
        ok([row('foundations', { userId: '22222222-2222-4222-8222-222222222222' })]),
        ok([row('markets'), row('markets')]),
      ],
    });
    const mine = await readEnrolments(api, owner);
    expect(mine.ok && mine.data.map((r) => r.pathSlug)).toEqual(['foundations', 'markets']);
    expect(of('myEnrollments')[0]!.url.search).toBe('');
    expect((await readEnrolments(api, owner)).ok).toBe(false);
    expect((await readEnrolments(api, owner)).ok).toBe(false);
    expect(enrolmentsFor(undefined).safeParse([]).success).toBe(true);
  });

  it('checks that a receipt is for this account and programme', () => {
    expect(enrolReceipt(owner, 'markets').safeParse(row('markets')).success).toBe(true);
    expect(enrolReceipt(owner, 'markets').safeParse(row('builder')).success).toBe(false);
    const left = { ...row('markets'), leftAt: '2026-10-05T08:00:00.000Z' };
    expect(leaveReceipt(owner, 'markets').safeParse(left).success).toBe(true);
    expect(leaveReceipt(owner, 'markets').safeParse(row('markets')).success).toBe(false);
    expect(leaveReceipt('22222222-2222-4222-8222-222222222222', 'markets').safeParse(left).success).toBe(false);
  });

  const lost = { ok: false as const, reason: 'uncertain' as const, message: 'unknown' };
  const notRecorded = () => ({ ok: false as const, reason: 'aborted' as const, code: 'academy.not_recorded', message: 'not recorded' });

  it('passes a reply through untouched when it arrived, and never reads in that case', async () => {
    let reads = 0;
    const read = async () => {
      reads++;
      return { ok: true as const, data: [] };
    };
    const done = { ok: true as const, data: { any: 1 } };
    const refused = { ok: false as const, reason: 'error' as const, message: 'no', code: 'academy.enrollment_not_found' };
    expect(await settleByReading(done, read, () => true, notRecorded)).toBe(done);
    expect(await settleByReading(refused, read, () => true, notRecorded)).toBe(refused);
    expect(reads).toBe(0);
  });

  it('counts a lost reply as done when the enrolments show the change, and as not recorded when they do not', async () => {
    const enrolled = async () => ({ ok: true as const, data: [row('markets')] });
    const none = async () => ({ ok: true as const, data: [] });
    expect((await settleByReading(lost, enrolled, (rows) => rows.some((r) => r.pathSlug === 'markets'), notRecorded)).ok).toBe(true);
    expect(await settleByReading(lost, none, (rows) => rows.some((r) => r.pathSlug === 'markets'), notRecorded)).toMatchObject({
      ok: false,
      code: 'academy.not_recorded',
    });
    expect((await settleByReading(lost, none, (rows) => !rows.some((r) => r.pathSlug === 'markets'), notRecorded)).ok).toBe(true);
  });

  it('keeps the lost-reply answer when the enrolments cannot be read either', async () => {
    const unreadable = async () => ({ ok: false as const, reason: 'unreachable' as const, message: 'down' });
    expect(await settleByReading(lost, unreadable, () => true, notRecorded)).toBe(lost);
  });

  it('settles a leave whose reply was lost from the real wire: one POST with the leave reference, one read', async () => {
    const { api, of } = harness({ leaveCertPath: [lostReply()], myEnrollments: [ok([row('foundations')])] });
    const sent = await callAs(
      api,
      ACADEMY_LEAVE_CERT_PATH,
      { pathSlug: 'markets', clientRequestId: 'leave-1' },
      leaveReceipt(owner, 'markets'),
    );
    const settled = await settleByReading(
      sent,
      () => readEnrolments(api, owner),
      (rows) => !rows.some((r) => r.pathSlug === 'markets'),
      notRecorded,
    );
    expect(settled.ok).toBe(true);
    expect(of('leaveCertPath')).toHaveLength(1);
    expect(of('leaveCertPath')[0]!.body).toEqual({ pathSlug: 'markets', clientRequestId: 'leave-1' });
    expect(of('myEnrollments')).toHaveLength(1);
  });
});
