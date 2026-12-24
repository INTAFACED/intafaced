/**
 * What a link in one of our mails brings along. It is read once, when the page opens, and leaves the address at once: it doesn't stay in the history,
 * no screen reads it, and nothing is stored. Whoever loads the page again presses the link again.
 */
export interface FromMail {
  for: 'new password' | 'get back in';
  /** Empty: the link was cut off on its way. */
  token: string;
}
const LINKS: Readonly<Record<string, { for: FromMail['for']; key: string; leaves: string }>> = {
  '/completePasswordReset': { for: 'new password', key: 'code', leaves: '/findPwd' },
  '/recover-account': { for: 'get back in', key: 'token', leaves: '/cannot-sign-in' },
};

export function takeFromMail(at: Pick<Location, 'pathname' | 'search'>, leave: (to: string) => void): FromMail | null {
  const said = new URLSearchParams(at.search),
    path = at.pathname.replace(/(.)\/+$/, '$1');
  // Today's app hands these two on to `/findPwd`, and so do links that somebody saved from there.
  const from =
    path === '/findPwd'
      ? said.has('code')
        ? '/completePasswordReset'
        : said.get('at') === 'recovery-link'
          ? '/recover-account'
          : path
      : path;
  const one = LINKS[from];
  if (!one) return null;
  const token = said.get(one.key)?.trim() ?? '';
  leave(one.leaves);
  return { for: one.for, token };
}
