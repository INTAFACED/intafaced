/**
 * Letters to Support, kept by our own service. What somebody typed is never lost to a line that breaks: the same words go out again under the same name,
 * so they become one letter, and one answer.
 */
import {
  SUPPORT_CLOSE,
  SUPPORT_COMMENT,
  SUPPORT_CREATE,
  SUPPORT_LIST_COMMENTS,
  SUPPORT_LIST_MINE,
  SUPPORT_RATE,
  SUPPORT_RATING,
} from '@intafaced/contracts/support-customer-procedures';
import type { SupportComment, SupportTicket } from '@intafaced/contracts/support';
import type { ApiClient } from '../../../shared/api';
import { LETTER_MOST, type Letter, type LetterAbout, type LetterLine, type Letters } from '../../plug/letters';
import type { Answer } from '../../plug/person';
import { live, map, perKeyLately, type Store } from '../store';
import { done, mayHaveHappened, refused, wordsOf, type Failed } from './parts';
import type { MakeOwn } from './reads';

const LIST_MS = 30_000;
const LINES_MS = 10_000;
const MOST = 200;
const KIND = { account: 'account', trading: 'trading', money: 'deposit_withdraw', other: 'other' } as const satisfies Record<
  LetterAbout,
  string
>;

const WORDS: Readonly<Record<string, string>> = {
  'support.comment_secret_refused': 'Your message contains a card number or a wallet’s recovery phrase. Remove it. We never need it.',
  'support.comment.terminal': 'This message is closed. Write a new one.',
  'support.comment_cap_reached': 'Reply limit reached for this message. Write a new one.',
  'support.comment_cap_unset': 'Replies aren’t available right now. Write a new message.',
  'support.not_found': 'This message isn’t on your account.',
  'support.settle.refused': 'Our team is working on it, so it can’t be closed yet. Reply if it is resolved.',
  'support.transition_same_status': 'It is already closed.',
  'support.already_rated': 'You already told us how this went.',
  'support.rate_status_refused': 'This message is open again. Tell us once it is resolved.',
  'support.transition_illegal': 'It can’t be closed right now. Tell us in a reply.',
};
const CODE = /\bsupport(?:\.[a-z0-9_]+)+/;
/** Nothing of theirs is thrown away after this: the page keeps the words, and says so. */
export function notSent(one: Failed): Answer {
  if (mayHaveHappened(one))
    return { result: 'unanswered', words: 'No response, so it may have arrived. Send it again. It won’t arrive twice.' };
  const code = CODE.exec(one.code ?? '')?.[0] ?? CODE.exec(one.message)?.[0];
  if (code) return refused(code, WORDS[code] ?? 'That can’t be done right now. Nothing was sent. Try again in a minute.');
  return refused('letter', wordsOf(one));
}

/** Our service counts from one to five. They are asked for a yes or a no, so the ends of it are sent, and the middle counts as a yes. */
const SCORE = { yes: 5, no: 1, least: 3 } as const;
type Said = 'helped' | 'did not help' | 'not said';
const saidOf = (row: { score: number } | null): Said => (row === null ? 'not said' : row.score >= SCORE.least ? 'helped' : 'did not help');

const TITLE = 80;
/** What a letter is called: its first line, or as many whole words of it as fit. */
export function titleOf(words: string): string {
  const first = words.trim().split(/\n/)[0]!.trim();
  if (first.length <= TITLE) return first;
  const cut = first.slice(0, TITLE - 1);
  return `${cut.replace(/\s+\S*$/, '') || cut}…`;
}
export const numberOf = (id: string): string => `#${id.replace(/-/g, '').slice(0, 8).toUpperCase()}`;

export const letterOf = (
  row: Pick<SupportTicket, 'id' | 'subject' | 'body' | 'status' | 'customerStatus' | 'createdAt' | 'updatedAt'>,
): Letter => ({
  id: row.id,
  number: numberOf(row.id),
  title: row.subject,
  words: row.body,
  at: Date.parse(row.createdAt),
  changed: Date.parse(row.updatedAt),
  is:
    row.status === 'closed'
      ? 'over'
      : row.status === 'resolved'
        ? 'settled'
        : row.customerStatus === 'awaiting_reply'
          ? 'answered'
          : 'with us',
});
/** What people here write to each other never reaches the page, whatever the service sends. */
export const linesOf = (rows: readonly SupportComment[]): LetterLine[] =>
  rows
    .filter((one) => one.visibility === 'public')
    .map((one) => ({
      id: one.id,
      by: one.authorRole === 'user' ? ('you' as const) : ('us' as const),
      words: one.body,
      at: Date.parse(one.createdAt),
    }))
    .sort((a, b) => a.at - b.at);

/** What keeps these words from being sent at all. */
export const wrong = (words: string): Answer | null =>
  !words
    ? refused('empty', 'Write something first.', { field: 'reason' })
    : words.length > LETTER_MOST
      ? refused('too_long', 'Too long. 10,000 characters maximum.', { field: 'reason' })
      : null;

export function createLetters({ api, userId, own }: { api: () => ApiClient; userId: Store<string | null>; own: MakeOwn }): Letters {
  const who = (): string => userId.read() ?? '';
  const mine = own(
    'letters',
    (signal) => api().call(SUPPORT_LIST_MINE, { limit: MOST }, { signal, accept: (rows) => rows.every((row) => row.userId === who()) }),
    LIST_MS,
    'Your messages can’t be read right now.',
  );
  const reading = perKeyLately((id: string) => {
    const read = own(
      `letter-${id}`,
      (signal) =>
        api().call(
          SUPPORT_LIST_COMMENTS,
          { ticketId: id, limit: MOST },
          { signal, accept: (rows) => rows.every((row) => row.ticketId === id) },
        ),
      LINES_MS,
      'The replies can’t be read right now.',
    );
    const lines = live<readonly LetterLine[]>(
      (get) => get(userId) ?? '',
      (get) => map(get(read.now), linesOf),
    );
    return { read: lines.read, watch: lines.watch, again: read.again };
  });
  const rating = perKeyLately((id: string) => {
    const read = own<{ said: Said }>(
      `letter-rated-${id}`,
      async (signal) => {
        const now = await api().call(
          SUPPORT_RATING,
          { ticketId: id },
          { signal, accept: (row) => row === null || (row.ticketId === id && row.userId === who()) },
        );
        // An answer that is empty counts as none, so "nothing yet" has a word of its own from here on.
        return now.ok ? { ok: true, data: { said: saidOf(now.data) } } : now;
      },
      LIST_MS,
      'What you said of it can’t be read right now.',
    );
    const said = live<Said>(
      (get) => get(userId) ?? '',
      (get) => map(get(read.now), (now) => now.said),
    );
    return { read: said.read, watch: said.watch, again: read.again };
  });
  /** The name each text goes out under, until it has arrived. */
  const names = new Map<string, string>();
  const nameOf = (text: string): string => {
    const name = names.get(text) ?? `letter:${crypto.randomUUID()}`;
    names.set(text, name);
    return name;
  };
  return {
    list: live<readonly Letter[]>(
      (get) => get(userId) ?? '',
      (get) => map(get(mine.now), (rows) => rows.map(letterOf).sort((a, b) => b.changed - a.changed)),
    ),
    lines: (id) => reading(id),
    async write(about, typed) {
      const body = typed.trim(),
        no = wrong(body),
        key = JSON.stringify([who(), about, body]),
        user = who();
      if (no) return no;
      const answer = await api().call(
        SUPPORT_CREATE,
        { category: KIND[about], subject: titleOf(body), body, clientRequestId: nameOf(key) },
        { accept: (row) => row.userId === user && row.body === body },
      );
      if (!answer.ok) return notSent(answer);
      names.delete(key);
      mine.again();
      return { ...done(`Received. Reference: ${numberOf(answer.data.id)}.`), id: answer.data.id };
    },
    async answer(id, typed) {
      const body = typed.trim(),
        no = wrong(body),
        key = JSON.stringify([who(), id, body]);
      if (no) return no;
      const answer = await api().call(
        SUPPORT_COMMENT,
        { ticketId: id, body, clientRequestId: nameOf(key) },
        { accept: (row) => row.ticketId === id && row.body === body },
      );
      if (!answer.ok) return notSent(answer);
      names.delete(key);
      reading(id).again();
      mine.again();
      return done('Sent.');
    },
    async settle(id) {
      const answer = await api().call(SUPPORT_CLOSE, { ticketId: id, clientRequestId: `close:${id}` }, { accept: (row) => row.id === id });
      mine.again();
      return answer.ok ? done('Closed.') : notSent(answer);
    },
    rated: (id) => rating(id),
    async rate(id, helped) {
      const user = who(),
        answer = await api().call(
          SUPPORT_RATE,
          { ticketId: id, score: helped ? SCORE.yes : SCORE.no, clientRequestId: `rate:${id}:${helped ? 'yes' : 'no'}` },
          { accept: (row) => row.ticketId === id && row.userId === user },
        );
      rating(id).again();
      return answer.ok ? done('Sent.') : notSent(answer);
    },
  };
}
