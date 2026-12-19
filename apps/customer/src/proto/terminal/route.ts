export type TerminalRoute =
  { kind: 'desk'; search: string } | { kind: 'markets' } | { kind: 'coin'; asset: string } | { kind: 'home' } | { kind: 'money' };

export function matchTerminalRoute(path: string, search: string): TerminalRoute | null {
  if (path === '/trade/futures' || path.startsWith('/trade/futures/')) return { kind: 'desk', search };
  if (path === '/trade' || path === '/trade/markets') return { kind: 'markets' };
  const coinMatch = /^\/coin\/([A-Za-z0-9]+)\/?$/.exec(path);
  if (coinMatch?.[1]) return { kind: 'coin', asset: coinMatch[1].toUpperCase() };
  if (path === '/home') return { kind: 'home' };
  if (path === '/money' || path.startsWith('/money/')) return { kind: 'money' };
  return null;
}
