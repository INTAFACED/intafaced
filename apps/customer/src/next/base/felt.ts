/**
 * "Weird: the stop jumped." One sentence to us from wherever somebody stands, and they go on trading. Where the page around the app takes such a sentence it
 * goes there, with the place and the size of the screen. Everywhere else it is a letter to Support. Nobody is told that it arrived before it has.
 */
import type { Letters } from '../plug/letters.ts';

export const FELT = 'intafaced:felt';
export const SENT = 'Sent. Keep trading.';
/** What the word on the desk writes into Search. */
export const WEIRD = 'weird: ';
/** An answer that takes longer is none. */
const LONGEST = 6_000;
/** So much of a sentence is taken. */
export const FELT_MOST = 600;

export interface Felt {
  words: string;
  /** The room and what stands in it, without anything else the address may hold. */
  where: string;
  market: string | null;
  screen: string;
  answer(arrived: boolean): void;
}
const page = (): string | undefined => (typeof document === 'undefined' ? undefined : document.documentElement.dataset['felt']);
/** Does the page around the app take a sentence? It says so on the page itself, before the app is drawn. */
export const taken = (): boolean => page() !== undefined;
/** And does it keep what is pressed and seen here for some days, so that we can look at the moment? Whoever comes in is told: `KEPT`. */
export const kept = (): boolean => page() === 'seen';
export const KEPT =
  'We keep what you press and see here for seven days, so that we can look at a moment you call weird. Never a password or a code.';

/** What may be known of an address: the room, and which market or panel. A payment, an invitation or a key in it stays here. */
const ROOMS =
    /^\/(?:trade|desk|home|money|markets|activity|account|help|replay|follow|lab|pay|card)?(?:\/(?:futures|spot|positions|orders))?(?=\/|$)/,
  SHOWS = /^(?:symbol|market|coin|layout|tab|room|part|place)$/;
export function whereOf(at: { pathname: string; search: string }): string {
  const room = ROOMS.exec(at.pathname)?.[0] || '/',
    shows = [...new URLSearchParams(at.search)]
      .filter(([k, v]) => SHOWS.test(k) && /^[\w:/ -]{1,24}$/.test(v))
      .map(([k, v]) => `${k}=${v}`);
  return shows.length ? `${room}?${shows.join('&')}` : room;
}
const product = (): string => {
  const { dataset } = document.documentElement;
  return dataset['phone'] !== undefined ? 'phone' : document.querySelector('.summit') ? 'desk' : 'Home';
};

export interface Came {
  words: string;
  good: boolean;
}
const LOST: Came = { words: 'It didn’t reach us. Your words are still here: press Enter again.', good: false };
/** Sends it once. The same sentence sent again within minutes is still one. */
export function send(words: string, market: string | null, letters: Letters | undefined): Promise<Came> {
  const said = words.trim().slice(0, FELT_MOST);
  if (!taken())
    return letters
      ? letters.write('other', said).then(
          (a) => (a.result === 'done' ? { words: SENT, good: true } : { words: 'words' in a ? a.words : LOST.words, good: false }),
          () => LOST,
        )
      : Promise.resolve(LOST);
  return new Promise((done) => {
    const late = setTimeout(() => done(LOST), LONGEST);
    window.dispatchEvent(
      new CustomEvent<Felt>(FELT, {
        detail: {
          words: said,
          where: whereOf(location),
          market,
          screen: `${product()} ${innerWidth}×${innerHeight} @${devicePixelRatio}`,
          answer: (arrived) => {
            clearTimeout(late);
            done(arrived ? { words: SENT, good: true } : LOST);
          },
        },
      }),
    );
  });
}
