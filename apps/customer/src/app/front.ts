export type Front = 'old' | 'next';

export const FRONT_KEY = 'intafaced.front.v1';

/**
 * Which front this browser shows. `?front=next` turns the new one on here and `?front=old` turns it off; after that the
 * plain address keeps the choice. The head script in `boot.ts` decides the same thing before anything is drawn.
 */
export function chosenFront(): Front {
  const asked = new URLSearchParams(location.search).get('front');
  try {
    if (asked === 'next') localStorage.setItem(FRONT_KEY, 'next');
    else if (asked !== null) localStorage.removeItem(FRONT_KEY);
    else return localStorage.getItem(FRONT_KEY) === 'next' ? 'next' : 'old';
  } catch {}
  return asked === 'next' ? 'next' : 'old';
}

/** Takes the switch out of the address, so that no route or shared link carries it. */
export function dropFrontFromAddress(): void {
  const url = new URL(location.href);
  if (!url.searchParams.has('front')) return;
  url.searchParams.delete('front');
  history.replaceState(history.state, '', `${url.pathname}${url.search}${url.hash}`);
}
