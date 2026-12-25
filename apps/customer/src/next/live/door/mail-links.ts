/**
 * The links in our mails that need no way in: they confirm an address, freeze the account, open a letter to Support, and begin or stop the mails about whether
 * everything works. Each stands alone, does nothing before somebody presses it (a mail program opens links to look at them), and its token leaves the address at once.
 */
import { IDENTITY_AUTH_CONFIRM_EMAIL } from '@intafaced/contracts/identity-auth-procedures';
import { IDENTITY_FREEZE_LINK_REDEEM } from '@intafaced/contracts/identity-freeze-link-procedures';
import { SUPPORT_GUEST_REQUEST_PATH, SUPPORT_GUEST_VERIFY_PATH } from '@intafaced/contracts/support-guest';
import { SUPPORT_GUEST_VERIFY } from '@intafaced/contracts/support-guest-verify-procedures';
import type { ApiClient } from '../../../shared/api';
import { dateWords, timeWords } from '../../ui/columns/locale';
import { mayHaveHappened, wordsOf, type Failed } from '../you/parts';
import { isGone, WRITE_AGAIN } from './guest-letter';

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
  /** What came of it. `again`: nobody knows, or it can be pressed once more. `opens`: the page it was for. */
  press(): Promise<Says | { again: string } | { opens: string }>;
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
const HOME = { to: '/home', words: 'Go to Home' };
const NO_UPDATES: Says = {
  title: 'This link doesn’t work any more',
  words: 'Nothing was changed. The newest of these emails has a link that works.',
  next: HOME,
};
const GONE = new Set(['auth.email_confirm_used', 'auth.email_confirm_expired', 'auth.email_confirm_invalid']);
const again = (answer: Failed): { again: string } => ({
  again: mayHaveHappened(answer) ? 'No answer came, so it may have happened. Press again: twice does no harm.' : wordsOf(answer),
});
const at = (iso: string): string => {
  const time = Date.parse(iso);
  return `${dateWords(time, { weekday: 'long', day: 'numeric', month: 'long' })} at ${timeWords(time, { hour: '2-digit', minute: '2-digit' })}`;
};

type Api = () => Pick<ApiClient, 'call'>;

/** The mails about whether everything works. Hardly anybody presses one of these, so their calls come only then. */
function updates(path: string, token: string, api: Api): MailLink {
  const begins = path === '/status/confirm';
  return {
    ...(begins
      ? {
          title: 'Emails about whether everything works',
          words: 'Press Confirm, and we write to you when something stops working and when it works again.',
          act: 'Confirm',
        }
      : {
          title: 'Stop these emails?',
          words:
            path === '/status/manage'
              ? 'Choosing which ones you get isn’t in this app yet. You can stop all of them here.'
              : 'We then no longer write to you about whether everything works.',
          act: 'Stop them',
        }),
    dead: token ? null : NO_UPDATES,
    async press() {
      const calls = await import('@intafaced/contracts/notify-status-page-procedures'),
        answer = await api().call(
          begins ? calls.NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_CONFIRM : calls.NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_UNSUBSCRIBE,
          { token },
        );
      if (!answer.ok) return answer.code === 'status.subscription_link_invalid' ? NO_UPDATES : again(answer);
      return answer.data.state === 'active'
        ? { title: 'You get these emails now', words: 'Each of them has a link that stops them.', next: HOME }
        : { title: 'These emails are stopped', words: 'We no longer write to you about whether everything works.', next: HOME };
    },
  };
}

/** Support gets the letter with this press, and not before: until then nobody has said that the address is theirs. */
const letter = (token: string, api: Api): MailLink => ({
  title: 'Send your letter',
  words: 'Press Send, and Support has it. You read the answer on the page that opens then.',
  act: 'Send',
  dead: token ? null : WRITE_AGAIN,
  async press() {
    const answer = await api().call(SUPPORT_GUEST_VERIFY, { token });
    if (answer.ok) return { opens: `${SUPPORT_GUEST_REQUEST_PATH}#${new URLSearchParams({ access: answer.data.access }).toString()}` };
    return isGone(answer) ? WRITE_AGAIN : again(answer);
  },
});

const IN_SEARCH = new Set(['/confirm-email', '/status/confirm', '/status/manage', '/status/unsubscribe']);
const IN_HASH = new Set(['/freeze/confirm', SUPPORT_GUEST_VERIFY_PATH]);
export function takeMailLink(from: Pick<Location, 'pathname' | 'search' | 'hash'>, leave: (to: string) => void, api: Api): MailLink | null {
  const path = from.pathname.replace(/(.)\/+$/, '$1');
  if (!IN_SEARCH.has(path) && !IN_HASH.has(path)) return null;
  const token = new URLSearchParams(IN_HASH.has(path) ? from.hash.slice(1) : from.search).get('token')?.trim() ?? '';
  leave(path);
  if (path.startsWith('/status/')) return updates(path, token, api);
  if (path === SUPPORT_GUEST_VERIFY_PATH) return letter(token, api);
  if (path === '/confirm-email')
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
