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
  'support.comment_secret_refused': 'There is a card number or the words of a wallet in it. Take them out: nobody here ever needs them.',
  'support.comment.terminal': 'This letter is over, so it takes no answer. Write a new one.',
  'support.comment_cap_reached': 'That is as many answers as one letter takes. Write a new one.',
  'support.comment_cap_unset': 'Answers can’t be taken right now. Write a new letter.',
  'support.not_found': 'This letter isn’t on your account.',
  'support.settle.refused': 'Somebody here is working on it, so it can’t be ended yet. Tell them in an answer.',
  'support.transition_same_status': 'It is over already.',
  'support.transition_illegal': 'It can’t be ended as it stands. Tell us in an answer.',
};
const CODE = /\bsupport(?:\.[a-z0-9_]+)+/;
/** Nothing of theirs is thrown away after this: the page keeps the words, and says so. */
export function notSent(one: Failed): Answer {
  if (mayHaveHappened(one))
    return { result: 'unanswered', words: 'No answer came, so it may have arrived. Send it again: it never arrives twice.' };
  const code = CODE.exec(one.code ?? '')?.[0] ?? CODE.exec(one.message)?.[0];
  if (code) return refused(code, WORDS[code] ?? 'That can’t be done right now. Nothing was sent. Try again in a minute.');
  return refused('letter', wordsOf(one));
}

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
      ? refused('too_long', 'That is too long. 10,000 letters are the most.', { field: 'reason' })
      : null;

export function createLetters({ api, userId, own }: { api: () => ApiClient; userId: Store<string | null>; own: MakeOwn }): Letters {
  const who = (): string => userId.read() ?? '';
  const mine = own(
    'letters',
    (signal) => api().call(SUPPORT_LIST_MINE, { limit: MOST }, { signal, accept: (rows) => rows.every((row) => row.userId === who()) }),
    LIST_MS,
    'Your letters can’t be read right now.',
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
      'What was answered can’t be read right now.',
    );
    const lines = live<readonly LetterLine[]>(
      (get) => get(userId) ?? '',
      (get) => map(get(read.now), linesOf),
    );
    return { read: lines.read, watch: lines.watch, again: read.again };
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
      return { ...done(`We have it. Its number is ${numberOf(answer.data.id)}.`), id: answer.data.id };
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
      return answer.ok ? done('Good. It is over.') : notSent(answer);
    },
  };
}
