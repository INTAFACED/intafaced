/**
 * Somebody said yes to our bot in Discord, and Discord opened a page of ours again. What it gave them works once, so it leaves the address at once: nobody
 * passes it on with the page, and loading the page anew doesn't ask with it a second time.
 */
export function takeBack(): { readonly code: string; readonly state: string } | null {
  const { search, pathname } = location,
    said = new URLSearchParams(search),
    [code, state] = [said.get('code'), said.get('state')];
  if (search !== '') history.replaceState(history.state, '', pathname);
  return code && state ? { code, state } : null;
}
export const NO_YES = 'Discord sent nobody back with a yes, so nothing has changed. Open it again from your page.';
