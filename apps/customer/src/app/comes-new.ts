/**
 * Somebody who comes for the first time, by a plain address: the front page, Home or the desk itself. Whatever else stands in an address, such as a market or a
 * trade, is where somebody wanted to go. A link that says `around` itself opens it for everybody, however often they have been here. `kept`: the names of everything this browser keeps for us. The head script runs this very function before any file of
 * the app is here, so it stands on its own and reads nothing but what it is given.
 */
export function comesNew(at: { pathname: string; search: string; hash: string }, kept: readonly string[]): boolean {
  const path = at.pathname.replace(/(.)\/+$/, '$1');
  if (!['/', '/home', '/trade/futures'].includes(path) || at.hash.length > 1) return false;
  const said = new URLSearchParams(at.search),
    film = said.get('from') === 'film';
  if (said.has('around')) return true;
  for (const [name, value] of said) {
    // Where a link was found says nothing about where it leads.
    if (name === 'try' || name.startsWith('utm_')) continue;
    if (!film) return false;
    // At the film's end most press "Open desk" or scroll on. Whoever pressed one certain thing there gets that.
    if (name === 'place' && !['charts', 'trading', 'focus'].includes(value)) return false;
  }
  // The film keeps a few things of its own under our name. They are no visit.
  return !kept.some((name) => name.startsWith('intafaced') && !name.startsWith('intafaced.next.film.'));
}
