/** Support replies have the same visibility and refusal rules at the door and inside the account. */
import type { SupportComment } from '@intafaced/contracts/support';
import { LETTER_MOST, type LetterLine } from '../../plug/letters';
import type { Answer } from '../../plug/person';
import { mayHaveHappened, refused, wordsOf, type Failed } from './parts';

export { letterOf } from './letter-list';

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
