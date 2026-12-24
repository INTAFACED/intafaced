import { describe, expect, it } from 'vitest';
import type { SupportComment, SupportTicket } from '@intafaced/contracts/support';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { MakeOwn } from './reads';
import type { Known, Live } from '../../plug';
import type { Inbox, MarketsPart } from '../../plug/markets';
import { createTalks, linesOf, talkOf, titleOf, withAnswers } from './support';

const ME = '018f3b7a-0000-7000-8000-000000000001',
  OTHER = '018f3b7a-0000-7000-8000-000000000002',
  TALK = '018f3b7a-0000-7000-8000-0000000000aa';
const ticket = (more: Partial<SupportTicket> = {}): SupportTicket => ({
  id: TALK,
  userId: ME,
  category: 'other',
  subject: 'My stop is gone.',
  body: 'My stop is gone. It was there this morning.',
  status: 'open',
  assigneeId: null,
  createdAt: '2026-12-25T01:00:00.000Z',
  updatedAt: '2026-12-25T01:00:00.000Z',
  ...more,
});
const comment = (more: Partial<SupportComment> = {}): SupportComment => ({
  id: '018f3b7a-0000-7000-8000-0000000000bb',
  ticketId: TALK,
  authorId: OTHER,
  authorRole: 'operator',
  visibility: 'public',
  body: 'We look at it.',
  createdAt: '2026-12-25T02:00:00.000Z',
  ...more,
});
type Sent = { path: string; input: Record<string, unknown> };
const LOST: ApiResult<never> = { ok: false, reason: 'uncertain', message: 'No answer.' };

const partial = <T>(one: Partial<T>): T => one as T;
/** The service as the app meets it: what comes back is held against `accept`, as the real client does. */
function talks(answer: (one: Sent) => unknown) {
  const sent: Sent[] = [];
  const call = async (record: { path: string }, input: Record<string, unknown>, opts?: { accept?(row: unknown): boolean }) => {
    const one = { path: record.path, input };
    sent.push(one);
    const said = answer(one) as ApiResult<unknown>;
    return said.ok && opts?.accept && !opts.accept(said.data) ? { ok: false, reason: 'invalid_response', message: 'Not ours.' } : said;
  };
  const own: MakeOwn = (_name, _load, _every, why) => ({
    now: { read: () => ({ missing: 'unread', why }), watch: () => () => undefined },
    again: () => undefined,
  });
  const made = createTalks({
    api: () => partial<ApiClient>({ call: call as ApiClient['call'] }),
    userId: { read: () => ME, watch: () => () => undefined },
    own,
  });
  return { sent, ...made };
}

describe('writing to us', () => {
  const ask = { do: 'ask a person', words: ticket().body, about: { kind: 'something else', id: null } } as const;

  // Catches: an answer that got lost, a second press, and two requests about one thing.
  it('sends the same message under the same name until it is known to have arrived, and a new one after', async () => {
    let up = false;
    const t = talks(({ path }) => (path === 'createdByRequest' ? { ok: true, data: null } : up ? { ok: true, data: ticket() } : LOST));
    expect(await t.do(ask)).toMatchObject({ result: 'refused', field: 'reason' });
    up = true;
    expect(await t.do(ask)).toMatchObject({ result: 'done' });
    expect(await t.do(ask)).toMatchObject({ result: 'done' });
    const names = t.sent.filter((one) => one.path === 'create').map((one) => one.input['clientRequestId']);
    expect(names).toHaveLength(3);
    expect(names[1]).toBe(names[0]);
    expect(names[2]).not.toBe(names[0]);
  });
  it('knows a message that did arrive although its answer was lost', async () => {
    const t = talks(({ path }) => (path === 'createdByRequest' ? { ok: true, data: ticket() } : LOST));
    expect(await t.do(ask)).toMatchObject({ result: 'done' });
  });
  it('never says that a message arrived which the service keeps for somebody else', async () => {
    const t = talks(({ path }) =>
      path === 'comment'
        ? { ok: true, data: comment({ authorRole: 'user', body: 'Hello' }) }
        : { ok: true, data: ticket({ userId: OTHER }) },
    );
    expect(await t.do(ask)).toMatchObject({ result: 'refused' });
    expect(await t.do({ do: 'write', talk: TALK, words: 'Hello' })).toMatchObject({ result: 'refused' });
  });
  it('says in plain words why a recovery phrase was turned away, and that nothing went out', async () => {
    const t = talks(() => ({ ok: false, reason: 'refused', code: 'support.comment_secret_refused', message: 'refused' }));
    expect(await t.do(ask)).toMatchObject({ result: 'refused', words: expect.stringContaining('Never send those to anybody') });
  });
  it('leaves everything that isn’t a conversation to the rest', () => {
    const t = talks(() => LOST);
    expect(t.do({ do: 'rate', talk: TALK, good: true })).toBeNull();
    expect(t.before({ do: 'let them look', talk: TALK, hours: 24 })).toBeNull();
  });
});

describe('a conversation', () => {
  it('never holds a note our own people wrote to each other', () => {
    const lines = linesOf(ticket(), [comment(), comment({ id: 'x', visibility: 'internal', body: 'Check the wallet first' })]);
    expect(lines.map((one) => [one.by, one.words])).toEqual([
      ['you', ticket().body],
      ['us', 'We look at it.'],
    ]);
  });
  it('says whose turn it is', () => {
    expect(talkOf(ticket()).state).toBe('waits for us');
    expect(talkOf(ticket({ customerStatus: 'awaiting_reply' })).state).toBe('waits for you');
    expect(talkOf(ticket({ status: 'resolved', customerStatus: 'solved' })).state).toBe('solved');
    expect(talkOf(ticket({ status: 'closed', customerStatus: 'solved' })).state).toBe('closed');
  });
  it('is named by its first sentence, cut at a word', () => {
    expect(titleOf('My stop is gone. It was there.')).toBe('My stop is gone.');
    const long = titleOf(`${'word '.repeat(40)}end`);
    expect(long.length).toBeLessThanOrEqual(80);
    expect(long).toMatch(/word…$/);
  });
});

describe('our answer among the notices', () => {
  const still = <T>(value: T): Live<T> => {
    const now: Known<T> = { is: 'known', value, at: 0 };
    return { read: () => now, watch: () => () => undefined };
  };
  const stored = <T>(first: T): Live<T> & { set(next: T): void } => {
    let now: Known<T> = { is: 'known', value: first, at: 0 };
    return { read: () => now, watch: () => () => undefined, set: (value) => void (now = { is: 'known', value, at: 1 }) };
  };
  const userId = { read: () => ME, watch: () => () => undefined };
  function box(at: string, read = stored<Readonly<Record<string, number>>>({})) {
    const marked: unknown[] = [];
    const inbox: MarketsPart['inbox'] = {
      ...still<Inbox>({ list: [], unread: 2 }),
      mark: async (which) => (marked.push(which), { done: true }),
      older: async () => false,
      arrives: () => () => undefined,
    };
    const talks = still([talkOf(ticket({ customerStatus: 'awaiting_reply', updatedAt: at })), talkOf(ticket({ id: OTHER }))]);
    return { ...withAnswers(inbox, talks, read, userId), kept: read, marked };
  }
  const unread = (one: Live<Inbox>): number => {
    const now = one.read();
    return 'value' in now ? now.value.unread : -1;
  };

  // Catches: an answer nobody hears of, and one that stays new for ever or is forgotten when a second one comes.
  it('counts as new until it was read, and again when we write again', async () => {
    const first = box('2026-12-25T02:00:00.000Z');
    expect(unread(first)).toBe(3);
    await first.mark([`talk:${TALK}:${Date.parse('2026-12-25T02:00:00.000Z')}`]);
    expect(first.marked).toEqual([]);
    expect(unread(box('2026-12-25T02:00:00.000Z', first.kept))).toBe(2);
    expect(unread(box('2026-12-25T03:00:00.000Z', first.kept))).toBe(3);
  });
  it('is read with all the others, and leaves theirs to the service', async () => {
    const one = box('2026-12-25T02:00:00.000Z');
    await one.mark('all');
    expect(one.marked).toEqual(['all']);
    expect(unread(box('2026-12-25T02:00:00.000Z', one.kept))).toBe(2);
  });
});
