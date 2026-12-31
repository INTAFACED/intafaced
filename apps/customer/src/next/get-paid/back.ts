/**
 * Somebody said yes to our bot in Discord, and Discord opened a page of ours again. What it gave them works once, so it leaves the address at once: nobody
 * passes it on with the page, and loading the page anew doesn't ask with it a second time.
 */
export interface Back {
  readonly code: string;
  readonly state: string;
}
export function takeBack(): Back | null {
  const { search, pathname } = location,
    said = new URLSearchParams(search),
    [code, state] = [said.get('code'), said.get('state')];
  if (search !== '') history.replaceState(history.state, '', pathname);
  return code && state ? { code, state } : null;
}
/** The room of a leader, who is signed in there. The app keeps only the path when it opens, so what Discord gave them stands in it. */
export const toRoom = (back: Back | null): string =>
  `/my/get-paid/discord${back ? `-${encodeURIComponent(back.code)}.${encodeURIComponent(back.state)}` : ''}`;
/** The same, read in the room, from behind `discord-`. */
export function backOf(id: string): Back | null {
  const [code = '', state = ''] = id.split('.').map((part) => {
    try {
      return decodeURIComponent(part);
    } catch {
      return '';
    }
  });
  return code && state ? { code, state } : null;
}
export function clearBack(at: string): void {
  if (!at.startsWith('discord-')) return;
  const { pathname, search, hash } = location;
  history.replaceState(history.state, '', `${pathname.replace(/\/discord-[^/]*$/, '/discord')}${search}${hash}`);
}
export const NO_YES = 'Discord sent nobody back with a yes, so nothing has changed. Open it again from your page.';
