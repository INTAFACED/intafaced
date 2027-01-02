/**
 * Whether a link asks for the way around: `?around` at the front page, Home or the desk itself. Nobody else gets it: whoever is new begins at the two doors
 * of Home (`next/ui/first/doors.tsx`). The head script runs this very function before any file of the app is here, so it stands on its own and reads
 * nothing but what it is given.
 */
export function asksAround(at: { pathname: string; search: string; hash: string }): boolean {
  const path = at.pathname.replace(/(.)\/+$/, '$1');
  return ['/', '/home', '/trade/futures'].includes(path) && at.hash.length <= 1 && new URLSearchParams(at.search).has('around');
}
