/** Where somebody wanted to go before they had to sign in. Only a page of this console: never another site, whatever the address says. */
const OWN_PAGE = /^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?(?:\?[A-Za-z0-9=&_-]{1,200})?$/;

/** The middleware writes it on every request, so what a browser sends under this name counts for nothing. */
export const WANTED_HEADER = 'x-intafaced-wanted';

export function wantedPage(raw: unknown): string {
  return typeof raw === 'string' && OWN_PAGE.test(raw) && !/^\/(?:login|api)(?:[/?]|$)/.test(raw) ? raw : '/';
}

export function signInFor(raw: unknown): string {
  const page = wantedPage(raw);
  return page === '/' ? '/login' : `/login?to=${encodeURIComponent(page)}`;
}
