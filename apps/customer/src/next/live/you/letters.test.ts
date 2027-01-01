import { expect, it } from 'vitest';
import type { SupportComment, SupportTicket } from '@intafaced/contracts/support';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { MakeOwn } from './reads';
import { createLetters, letterOf, linesOf, titleOf } from './letters';

const ME = '018f3b7a-0000-7000-8000-000000000001',
  ID = '1a2b3c4d-0000-4000-8000-000000000002',
  TIME = '2026-12-24T10:00:00.000Z';
const ticket = (more: Partial<SupportTicket> = {}): SupportTicket => ({
  id: ID,
  userId: ME,
  category: 'trading',
  subject: 'A',
  body: 'A',
  status: 'open',
  assigneeId: null,
  createdAt: TIME,
  updatedAt: TIME,
  ...more,
});
type Sent = { clientRequestId: string; body: string; subject: string };
function letters(answer: (input: Sent) => ApiResult<unknown>) {
  const sent: Sent[] = [];
  const call = async (_: unknown, input: Sent) => (sent.push(input), answer(input));
  const api = { call: call as ApiClient['call'] } as ApiClient;
  const quiet = () => ({ now: { read: () => ({ missing: 'loading' as const }), watch: () => () => undefined }, again: () => undefined });
  return { sent, ...createLetters({ api: () => api, userId: { read: () => ME, watch: () => () => undefined }, own: quiet }) };
}

// Catches: one letter that arrives twice because the line broke after it was sent, and the same words refused as "sent already" days later.
it('sends the same words under the same name until they arrived, and under a new one after', async () => {
  let up = false;
  const { sent, write } = letters((input) =>
    up ? { ok: true, data: ticket({ body: input.body }) } : { ok: false, reason: 'uncertain', message: 'no answer' },
  );
  expect(await write('trading', ' My stop is gone \n')).toMatchObject({ result: 'unanswered' });
  up = true;
  expect(await write('trading', 'My stop is gone')).toMatchObject({ result: 'done', id: ID });
  await write('trading', 'My stop is gone');
  const names = sent.map(({ clientRequestId }) => clientRequestId);
  expect(names[1]).toBe(names[0]);
  expect(names[2]).not.toBe(names[0]);
});

// Catches: a yes that reaches us as a no, two answers about one letter because the first was lost, and somebody else's answer taken for theirs.
it('says how a letter went, once, and only of their own', async () => {
  const given = (more: object = {}) => ({ ticketId: ID, userId: ME, score: 5, note: null, createdAt: TIME, ...more });
  const sent: unknown[] = [];
  let data: ReturnType<typeof given> | null = given();
  const call = async (_: unknown, input: unknown, options: { accept(row: unknown): boolean }) => {
    sent.push(input);
    return options.accept(data) ? { ok: true, data } : { ok: false, reason: 'refused', message: 'not theirs' };
  };
  const api = { call: call as ApiClient['call'] } as ApiClient;
  const loads: Record<string, (signal: AbortSignal) => Promise<ApiResult<unknown>>> = {};
  const own: MakeOwn = (name, load) => {
    loads[name] = load;
    return { now: { read: () => ({ missing: 'loading' as const }), watch: () => () => undefined }, again: () => undefined };
  };
  const { rate, rated } = createLetters({ api: () => api, userId: { read: () => ME, watch: () => () => undefined }, own });
  expect(await rate(ID, true)).toMatchObject({ result: 'done' });
  await rate(ID, true);
  await rate(ID, false);
  expect(sent).toMatchObject([{ score: 5 }, { score: 5 }, { score: 1 }]);
  const names = sent.map((one) => (one as Sent).clientRequestId);
  expect([names[1] === names[0], names[2] === names[0]]).toEqual([true, false]);
  data = given({ userId: '018f3b7a-0000-7000-8000-00000000000f' });
  expect(await rate(ID, true)).not.toMatchObject({ result: 'done' });
  // "Nothing yet" is an answer: taken for silence, nobody would ever be asked.
  rated(ID).read();
  data = null;
  const load = loads[`letter-rated-${ID}`]!;
  expect(await load(new AbortController().signal)).toEqual({ ok: true, data: { said: 'not said' } });
  data = given({ score: 1 });
  expect(await load(new AbortController().signal)).toEqual({ ok: true, data: { said: 'did not help' } });
});

// Catches: what people here write to each other about somebody, shown to that person.
it('shows no line that was written for us only', () => {
  const line = (id: string, visibility: SupportComment['visibility'], authorRole: SupportComment['authorRole']): SupportComment => ({
    id,
    ticketId: ID,
    authorId: ME,
    authorRole,
    visibility,
    body: id,
    createdAt: TIME,
  });
  expect(linesOf([line('a', 'public', 'user'), line('b', 'internal', 'operator'), line('c', 'public', 'operator')])).toMatchObject([
    { id: 'a', by: 'you' },
    { id: 'c', by: 'us' },
  ]);
});

// Catches: "we answered" said of a letter nobody has answered, or a letter that can still be answered told as over.
it('says how a letter stands as the service does', () => {
  expect(letterOf(ticket()).is).toBe('with us');
  expect(letterOf(ticket({ customerStatus: 'awaiting_reply' })).is).toBe('answered');
  expect(letterOf(ticket({ status: 'resolved', customerStatus: 'awaiting_reply' })).is).toBe('settled');
  expect(letterOf(ticket({ status: 'closed' })).is).toBe('over');
  expect(titleOf(`${'word '.repeat(40)}\nmore`).length).toBeLessThanOrEqual(80);
});
