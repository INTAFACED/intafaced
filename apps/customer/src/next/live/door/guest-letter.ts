/**
 * The letter of somebody who can't sign in. They have no account to read the answer in, so the link that opened it is their key: whoever has it reads
 * and answers this one letter, and nothing else. It leaves the address at once and stays in this tab, so a reload opens the letter again.
 */
import { SUPPORT_GUEST_REQUEST_PATH, SUPPORT_GUEST_LINK_EXPIRED, SUPPORT_GUEST_LINK_INVALID } from '@intafaced/contracts/support-guest';
import { SUPPORT_GUEST_REPLY } from '@intafaced/contracts/support-guest-reply-procedures';
import { SUPPORT_GUEST_THREAD } from '@intafaced/contracts/support-guest-thread-procedures';
import type { ApiClient } from '../../../shared/api';
import type { GuestAddress } from '../mail-address';
import type { Letter, LetterLine } from '../../plug/letters';
import type { Answer } from '../../plug/person';
import { letterOf, linesOf, notSent, wrong } from '../you/letters';
import { done, wordsOf, type Failed } from '../you/parts';
import type { Says } from './mail-links';

const MOST = 200;
export const WRITE_AGAIN: Says = {
  title: 'This link doesn’t work any more',
  words: 'It works only for a while. Write to us again, and use the new link.',
  next: { to: '/findPwd?at=locked-out', words: 'Write to us' },
};
export const isGone = ({ code, message }: Pick<Failed, 'code' | 'message'>): boolean =>
  [SUPPORT_GUEST_LINK_EXPIRED, SUPPORT_GUEST_LINK_INVALID].some((gone) => code === gone || message.includes(gone));

export interface GuestLetter {
  /** What they keep to come back: nothing else opens this letter again. */
  readonly link: string;
  /** `gone`: this link opens nothing any more. `why`: it can't be read right now. */
  read(): Promise<{ letter: Letter; lines: readonly LetterLine[] } | { gone: Says } | { why: string }>;
  answer(words: string): Promise<Answer>;
}

export function guestLetter({ origin, access }: GuestAddress, api: () => Pick<ApiClient, 'call'>): GuestLetter {
  let said: { body: string; name: string } | null = null;
  return {
    link: `${origin}${SUPPORT_GUEST_REQUEST_PATH}#${new URLSearchParams({ access }).toString()}`,
    async read() {
      if (!access) return { gone: WRITE_AGAIN };
      const answer = await api().call(SUPPORT_GUEST_THREAD, { access, limit: MOST });
      if (answer.ok) return { letter: letterOf(answer.data.ticket), lines: linesOf(answer.data.comments) };
      return isGone(answer) ? { gone: WRITE_AGAIN } : { why: wordsOf(answer) };
    },
    async answer(typed) {
      const body = typed.trim(),
        no = wrong(body);
      if (no) return no;
      // The same words go out again under the same name, so they arrive once.
      if (said?.body !== body) said = { body, name: `letter:${crypto.randomUUID()}` };
      const answer = await api().call(SUPPORT_GUEST_REPLY, { access, body, clientRequestId: said.name });
      if (!answer.ok) return notSent(answer);
      said = null;
      return done('Sent.');
    },
  };
}
