/**
 * The two links in our mails that need no way in: one confirms an address, one freezes the account. Each stands alone, does nothing before somebody presses
 * it (a mail program opens links to look at them), and its token leaves the address at once.
 */
import { IDENTITY_AUTH_CONFIRM_EMAIL } from '@intafaced/contracts/identity-auth-procedures';
import { IDENTITY_FREEZE_LINK_REDEEM } from '@intafaced/contracts/identity-freeze-link-procedures';
import type { ApiClient } from '../../../shared/api';
import { dateWords, timeWords } from '../../ui/columns/locale';
import { mayHaveHappened, wordsOf, type Failed } from '../you/parts';

export interface Says {
  title: string;
  words: string;
  /** Where they go on, and what the button there says. */
  next: { to: string; words: string };
}
export interface MailLink {
  title: string;
  words: string;
  act: string;
  /** What came of it. `again`: nobody knows, or it can be pressed once more. */
  press(): Promise<Says | { again: string }>;
  /** What it says when it can do nothing, because it was cut off on its way. */
  dead: Says | null;
}

const ACCOUNT = { to: '/uc/account', words: 'Go to your account' };
const SIGN_IN = { to: '/login', words: 'Sign in' };
const NO_ADDRESS: Says = {
  title: 'This link doesn’t work any more',
  words: 'It works once and only for a while. Your account says whether your address is confirmed, and sends you a new one.',
  next: ACCOUNT,
};
const NO_FREEZE: Says = {
  title: 'This link doesn’t work',
  words: 'It froze nothing now. Sign in, and freeze your account there.',
  next: SIGN_IN,
};
const GONE = new Set(['auth.email_confirm_used', 'auth.email_confirm_expired', 'auth.email_confirm_invalid']);
const again = (answer: Failed): { again: string } => ({
  again: mayHaveHappened(answer) ? 'No answer came, so it may have happened. Press again: twice does no harm.' : wordsOf(answer),
});
const at = (iso: string): string => {
  const time = Date.parse(iso);
  return `${dateWords(time, { weekday: 'long', day: 'numeric', month: 'long' })} at ${timeWords(time, { hour: '2-digit', minute: '2-digit' })}`;
};

export function takeMailLink(
  from: Pick<Location, 'pathname' | 'search' | 'hash'>,
  leave: (to: string) => void,
  api: () => Pick<ApiClient, 'call'>,
): MailLink | null {
  const path = from.pathname.replace(/(.)\/+$/, '$1');
  if (path !== '/confirm-email' && path !== '/freeze/confirm') return null;
  const freezes = path === '/freeze/confirm',
    token = new URLSearchParams(freezes ? from.hash.slice(1) : from.search).get('token')?.trim() ?? '';
  leave(path);
  if (!freezes)
    return {
      title: 'Confirm your email address',
      words: 'Press Confirm to say that this address is yours.',
      act: 'Confirm',
      dead: token ? null : NO_ADDRESS,
      async press() {
        const answer = await api().call(IDENTITY_AUTH_CONFIRM_EMAIL, { token });
        if (answer.ok)
          return { title: 'Your email address is confirmed', words: 'You can close this page, or go to your account.', next: ACCOUNT };
        return GONE.has(answer.code ?? '') ? NO_ADDRESS : again(answer);
      },
    };
  return {
    title: 'Freeze your account',
    words:
      'If the change in our mail wasn’t yours, freeze your account now. Every device is signed out and every key ends, and nobody can withdraw or change how you sign in until you open it again.',
    act: 'Freeze my account',
    dead: token ? null : NO_FREEZE,
    async press() {
      const answer = await api().call(IDENTITY_FREEZE_LINK_REDEEM, { token });
      if (!answer.ok) return answer.code === 'identity.freeze_link_invalid' ? NO_FREEZE : again(answer);
      const { firstUse, frozenNow, since } = answer.data;
      // This browser's own sign-in has ended with it: whatever loads here next is the way in, not a link that was used.
      leave(SIGN_IN.to);
      return frozenNow
        ? {
            title: 'Your account is frozen',
            words: `${firstUse ? 'Every device was signed out and every key ended.' : `It has been since ${at(since)}.`} Sign in to look at it, and open it again once you are safe.`,
            next: SIGN_IN,
          }
        : {
            title: 'Your account is not frozen now',
            words: `This link froze it on ${at(since)}, and it was opened again since. If a change wasn’t yours, sign in and freeze it again.`,
            next: SIGN_IN,
          };
    },
  };
}
