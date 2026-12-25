/**
 * Letters to Support, kept by our own service. What somebody typed is never lost to a line that breaks: the same words go out again under the same name,
 * so they become one letter, and one answer.
 */
import { SUPPORT_CLOSE, SUPPORT_COMMENT, SUPPORT_CREATE, SUPPORT_LIST_COMMENTS } from '@intafaced/contracts/support-customer-procedures';
import type { LetterAbout, LetterLine, Letters } from '../../plug/letters';
import { live, map, perKeyLately } from '../store';
import { createLetterList, MOST, numberOf, type LetterDeps } from './letter-list';
import { linesOf, notSent, wrong } from './letters';
import { done } from './parts';

const LINES_MS = 10_000;
const KIND = { account: 'account', trading: 'trading', money: 'deposit_withdraw', other: 'other' } as const satisfies Record<
  LetterAbout,
  string
>;

const TITLE = 80;
/** What a letter is called: its first line, or as many whole words of it as fit. */
export function titleOf(words: string): string {
  const first = words.trim().split(/\n/)[0]!.trim();
  if (first.length <= TITLE) return first;
  const cut = first.slice(0, TITLE - 1);
  return `${cut.replace(/\s+\S*$/, '') || cut}…`;
}
export function createLetters(deps: LetterDeps, mine = createLetterList(deps)): Letters {
  const { api, userId, own } = deps;
  const who = (): string => userId.read() ?? '';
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
    list: mine.list,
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
