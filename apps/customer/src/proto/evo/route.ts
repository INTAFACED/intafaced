/** The paths direction A rebuilds for the desktop. Everything else keeps today's screens. */
export function evoRoute(path: string, search: string): 'desk' | 'markets' | 'coin' | 'home' | null {
  if (new URLSearchParams(search).get('classic') === '1') return null;
  if (path === '/trade/futures') return 'desk';
  if (path === '/trade') return 'markets';
  if (/^\/coin\/[A-Za-z0-9]+\/?$/.test(path)) return 'coin';
  if (path === '/home') return 'home';
  return null;
}
