/**
 * Writing to us, and what we answered. Our support service keeps every conversation, the same ones as today's pages show. Nobody promised when an answer
 * comes, so nothing here says a time.
 */
import {
  SUPPORT_CLOSE,
  SUPPORT_COMMENT,
  SUPPORT_CREATE,
  SUPPORT_CREATED_BY_REQUEST,
  SUPPORT_LIST_COMMENTS,
  SUPPORT_LIST_MINE,
} from '@intafaced/contracts/support-customer-procedures';
import type { SupportComment, SupportTicket, SupportTicketCategory } from '@intafaced/contracts/support';
import type { ApiClient } from '../../../shared/api';
import type { Known, Live, Time } from '../../plug';
import type { Inbox, MarketsPart, Message } from '../../plug/markets';
import type { Answer, Before } from '../../plug/person';
import type { About, Rest, RestOrder, Talk, TalkLine } from '../../plug/rest';
import { all, derive, live, map, perKey, type Get, type Store } from '../store';
import { arrivalsOf } from './inbox';
import { done, failed, mayHaveHappened, refused, type Failed } from './parts';
import type { MakeOwn } from './reads';

/** Asked in every room, for the quiet sign that we answered. */
const LIST_MS = 60_000;
const OPEN_MS = 8_000;
const MOST = 100;
/** As many as the service gives at once. */
const LINES = 500;
const LONG = 10_000;
const TITLE = 80;

const DESK_OF: Readonly<Record<About['kind'], SupportTicketCategory>> = {
  account: 'account',
  key: 'account',
  trade: 'trading',
  order: 'trading',
  agent: 'trading',
  move: 'deposit_withdraw',
  trick: 'scam',
  'something else': 'other',
};
const KIND_OF: Partial<Record<SupportTicketCategory, About['kind']>> = {
  account: 'account',
  trading: 'trade',
  deposit_withdraw: 'move',
  scam: 'trick',
  phishing: 'trick',
};
/** What their own words are about, in one line: the first sentence, cut at a word. */
export function titleOf(words: string): string {
  const first =
    words
      .trim()
      .split(/\n|(?<=[.!?])\s/)[0]
      ?.trim() ?? '';
  if (first.length <= TITLE) return first;
  const cut = first.slice(0, TITLE - 1),
    at = cut.lastIndexOf(' ');
  return `${(at > TITLE / 2 ? cut.slice(0, at) : cut).trimEnd()}…`;
}
export function talkOf(one: SupportTicket): Talk {
  return {
    id: one.id,
    title: one.subject,
    about: { kind: KIND_OF[one.category] ?? 'something else', id: null },
    state:
      one.status === 'closed'
        ? 'closed'
        : one.status === 'resolved' || one.customerStatus === 'solved'
          ? 'solved'
          : one.customerStatus === 'awaiting_reply'
            ? 'waits for you'
            : 'waits for us',
    at: Date.parse(one.updatedAt),
    look: null,
    answer: null,
    rate: null,
  };
}
/** What they wrote first, and everything since. A note between our own people is never among it: the service keeps it back, and so does this. */
export const linesOf = (ticket: SupportTicket, comments: readonly SupportComment[]): readonly TalkLine[] => [
  { id: ticket.id, at: Date.parse(ticket.createdAt), by: 'you', name: null, words: ticket.body, state: 'sent' },
  ...comments
    .filter((one) => one.visibility === 'public')
    .map((one) => ({
      id: one.id,
      at: Date.parse(one.createdAt),
      by: one.authorRole === 'user' ? ('you' as const) : ('us' as const),
      name: null,
      words: one.body,
      state: 'sent' as const,
    })),
];

const WORDS: Readonly<Record<string, string>> = {
  'support.comment_secret_refused':
    'That holds a recovery phrase or a card number. Never send those to anybody, not to us either. Take it out, then send it.',
  'support.comment.terminal': 'This one is closed. Write to us anew.',
  'support.comment_cap_reached': 'That is as much as fits in one conversation. Start a new one.',
  'support.comment_cap_unset': 'Answers can’t be sent here yet. Nothing was sent.',
  'support.not_found': 'We don’t find this conversation any more.',
  'support.category_unknown': 'Nobody takes this subject yet. Pick another one.',
  'support.idempotency_conflict': 'This was sent already with other words. Look at the conversation first.',
  'support.transition_same_status': 'It is closed already.',
  'support.transition_illegal': 'It can’t be closed right now.',
  'support.settle.refused': 'Somebody here is still working on it, so it can’t be closed yet.',
};
const no = (one: Failed): Answer => {
  const own = WORDS[one.code ?? ''] ?? WORDS[one.message.trim()],
    said = failed(one, 'reason');
  return own && said.result === 'refused' ? { ...said, words: own } : said;
};
/** The words stay in the field, and pressing again sends the very same message: the service takes it once. */
const NOTHING_CAME: Answer = {
  result: 'refused',
  code: 'next.no_answer',
  words: 'No answer came back. Press again: it is the same message, so it can’t arrive twice.',
  field: 'reason',
};

export function createTalks({ api, userId, own }: { api: () => ApiClient; userId: Store<string | null>; own: MakeOwn }) {
  const whose = (get: Get): string => get(userId) ?? '';
  const list = own(
    'talks',
    (signal) =>
      api().call(SUPPORT_LIST_MINE, { limit: MOST }, { signal, accept: (rows) => rows.every((row) => row.userId === userId.read()) }),
    LIST_MS,
    'What you wrote to us can’t be read right now.',
  );
  const comments = perKey((id: string) =>
    own(
      `talk-${id}`,
      (signal) =>
        api().call(
          SUPPORT_LIST_COMMENTS,
          { ticketId: id, limit: LINES },
          { signal, accept: (rows) => rows.every((row) => row.ticketId === id) },
        ),
      OPEN_MS,
      'This conversation can’t be read right now.',
    ),
  );
  const lines = perKey((id: string) =>
    live<readonly TalkLine[]>(whose, (get) =>
      map(
        all([get(list.now), get(comments(id).now)] as const, (rows, said) => ({ ticket: rows.find((row) => row.id === id), said })),
        (it) => (it.ticket ? linesOf(it.ticket, it.said) : []),
      ),
    ),
  );

  /** One name for one message, for as long as nobody knows whether it arrived: the same words pressed again are the same message. */
  const names = new Map<string, string>();
  const nameOf = (what: string): string => {
    const name = names.get(what) ?? crypto.randomUUID();
    names.set(what, name);
    return name;
  };
  const wrong = (words: string): Answer | null =>
    !words
      ? refused('words', 'Write what it is about first.', { field: 'reason' })
      : words.length > LONG
        ? refused('words', `That is too long. ${LONG} letters are the most.`, { field: 'reason' })
        : null;

  async function ask(me: string, words: string, about: About): Promise<Answer> {
    const body = about.id ? `${words}\n\nAbout ${about.kind} ${about.id}` : words,
      category = DESK_OF[about.kind],
      subject = titleOf(words),
      what = `new:${me}:${category}:${body}`,
      clientRequestId = `create:${nameOf(what)}`;
    const answer = await api().call(
      SUPPORT_CREATE,
      { category, subject, body, clientRequestId },
      { accept: (row) => row.userId === me && row.category === category && row.subject === subject && row.body === body },
    );
    if (!answer.ok) {
      if (!mayHaveHappened(answer)) return no(answer);
      const kept = await api().call(
        SUPPORT_CREATED_BY_REQUEST,
        { clientRequestId },
        { accept: (row) => row === null || row.userId === me },
      );
      if (!kept.ok || !kept.data) return NOTHING_CAME;
    }
    names.delete(what);
    list.again();
    return done('We have it.');
  }
  async function write(me: string, id: string, body: string): Promise<Answer> {
    const what = `to:${me}:${id}:${body}`;
    const answer = await api().call(
      SUPPORT_COMMENT,
      { ticketId: id, body, clientRequestId: `reply:${nameOf(what)}` },
      { accept: (row) => row.ticketId === id && row.authorId === me && row.authorRole === 'user' && row.body === body },
    );
    if (!answer.ok) return mayHaveHappened(answer) ? NOTHING_CAME : no(answer);
    names.delete(what);
    comments(id).again();
    list.again();
    return done('Sent.');
  }
  async function close(me: string, id: string): Promise<Answer> {
    const answer = await api().call(
      SUPPORT_CLOSE,
      { ticketId: id, clientRequestId: `close:${id}` },
      { accept: (row) => row.id === id && row.userId === me && row.status === 'closed' },
    );
    list.again();
    return answer.ok ? done('Closed. You can still read it.') : no(answer);
  }

  return {
    talks: live<readonly Talk[]>(whose, (get) => map(get(list.now), (rows) => rows.map(talkOf).sort((a, b) => b.at - a.at))),
    lines,
    /** Null: it isn't about a conversation. */
    before: (order: RestOrder): Before | null =>
      order.do === 'ask a person' || order.do === 'write' || order.do === 'close talk'
        ? {
            refused: userId.read() ? null : 'Sign in first.',
            takes: order.do === 'close talk' ? ['Nobody can write in it any more. You can still read it.'] : [],
          }
        : null,
    do(order: RestOrder): Promise<Answer> | null {
      if (order.do !== 'ask a person' && order.do !== 'write' && order.do !== 'close talk') return null;
      const me = userId.read();
      if (!me) return Promise.resolve(refused('visitor', 'Sign in first.'));
      if (order.do === 'close talk') return close(me, order.talk);
      const words = order.words.trim(),
        odd = wrong(words);
      if (odd) return Promise.resolve(odd);
      return order.do === 'write' ? write(me, order.talk, words) : ask(me, words, order.about);
    },
  };
}
/** The person's own rules and their conversations are asked in one place: `rest.before` and `rest.do`. */
export function withTalks<R extends Pick<Rest, 'before' | 'do'>>(
  rules: R,
  { talks, lines, ...asked }: ReturnType<typeof createTalks>,
): R & Pick<Rest, 'talks' | 'lines'> {
  return {
    ...rules,
    talks,
    lines,
    before: (order) => asked.before(order) ?? rules.before(order),
    do: (order) => asked.do(order) ?? rules.do(order),
  };
}

/** Our last word in a conversation, as a notice. The service sends none for it, so it is made here. */
const noticeOf = (one: Talk, read: Readonly<Record<string, Time>>): Message => ({
  id: `talk:${one.id}:${one.at}`,
  at: one.at,
  about: 'support',
  title: one.state === 'solved' ? 'We marked it as solved' : 'We answered you',
  words: one.title,
  market: null,
  talk: one.id,
  weight: 'calm',
  read: (read[one.id] ?? 0) >= one.at,
});
/** What we answered stands among everything else that happened, with the same sign in every room. This device keeps which of it was read. */
export function withAnswers(
  inbox: MarketsPart['inbox'],
  talks: Live<readonly Talk[]>,
  read: Live<Readonly<Record<string, Time>>> & { set(next: Readonly<Record<string, Time>>): void },
  userId: Store<string | null>,
): MarketsPart['inbox'] {
  const ours = derive((get): readonly Message[] => {
    const [now, seen] = [get(talks), get(read)];
    if (!('value' in now) || !('value' in seen)) return [];
    return now.value.filter((one) => one.state === 'waits for you' || one.state === 'solved').map((one) => noticeOf(one, seen.value));
  });
  const both = derive((get): Known<Inbox> => {
    const [now, more] = [get(inbox), get(ours)];
    if (!('value' in now) || !more.length) return now;
    return {
      ...now,
      value: {
        list: [...now.value.list, ...more].sort((a, b) => b.at - a.at),
        unread: now.value.unread + more.filter((one) => !one.read).length,
      },
    };
  });
  return {
    ...both,
    async mark(which) {
      const mine = ours.read().filter((one) => !one.read && (which === 'all' || which.includes(one.id))),
        was = read.read();
      if (mine.length)
        read.set({
          ...('value' in was ? was.value : {}),
          ...Object.fromEntries(mine.flatMap((one) => (one.talk ? [[one.talk, one.at]] : []))),
        });
      const others = which === 'all' ? which : which.filter((id) => !id.startsWith('talk:'));
      return others.length ? inbox.mark(others) : { done: true };
    },
    older: inbox.older,
    arrives: arrivalsOf(both, userId),
  };
}
