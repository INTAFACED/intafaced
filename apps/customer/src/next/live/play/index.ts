/**
 * The account somebody has before they sign in: it begins with $10,000.00, takes orders at the live prices, and lives in this browser alone. The desk
 * asks about it exactly as it asks our service about anybody's. `hereFetch` is the one place where those questions turn around.
 */
import { ownPlace, type Here } from './own';
import { keptIn, type Kept } from './keeps';
import { answersOf, isAbout, type Question } from './stays';
import type { Answered, Exchange, RealMarket } from './exchange';
import type { Store } from '../store';

export type { Here } from './own';

const own = ownPlace();
let on = false;
/** The account this page had. After a sign-in it answers nothing any more, and what still asks about it doesn't go out instead. */
let had: Here | null = null;
const watchers = new Set<() => void>();
/** The account of this browser while nobody is signed in and the exchange trades with test money. Null: there is none. */
export const here: Store<Here | null> = {
  read: () => (on ? own.account() : null),
  watch(onChange) {
    watchers.add(onChange);
    return () => void watchers.delete(onChange);
  },
};
export function offerHere(next: boolean): void {
  if (next === on) return;
  on = next;
  if (next) had = own.account();
  for (const tell of Array.from(watchers)) tell();
}

let real: RealMarket | null = null;
/** What the page knows of the real market. Told once, when the page starts. */
export const fedBy = (market: RealMarket): void => void (real = market);

let kept: Kept | null = null;
let opened: Promise<Exchange> | null = null;
/** The engine comes with the first question about the account, and not with the page. */
function exchange({ address, seal }: Here): Promise<Exchange> {
  return (opened ??= (async () => {
    const { openExchange } = await import('./exchange');
    if (!real) throw new Error('nothing says yet what the market is');
    let made: Exchange | null = null;
    const places = own.places();
    kept = keptIn(places, { key: own.key, locks: globalThis.navigator?.locks, changed: () => made?.again() });
    if (globalThis.document?.visibilityState !== 'hidden') await kept.take();
    made = openExchange({ address, seal, kept, real });
    return made;
  })().catch((error: unknown) => {
    opened = null;
    throw error;
  }));
}
/** The tab somebody comes back to is the one that acts, and it shows what the others wrote. */
export function followTabs(): () => void {
  const seen = () => {
    if (document.visibilityState === 'visible') void kept?.take();
  };
  const wrote = (event: StorageEvent) => {
    if (event.key === own.key) kept?.look();
  };
  window.addEventListener('focus', seen);
  document.addEventListener('visibilitychange', seen);
  window.addEventListener('storage', wrote);
  return () => {
    window.removeEventListener('focus', seen);
    document.removeEventListener('visibilitychange', seen);
    window.removeEventListener('storage', wrote);
  };
}

const JSON_ANSWER = { 'content-type': 'application/json; charset=utf-8' };
const reply = ({ status, text }: Answered): Response => new Response(text, { status, headers: JSON_ANSWER });
const NOBODY: Answered = {
  status: 422,
  text: JSON.stringify({
    code: 'BadRequest',
    message: 'This account lives in this browser alone.',
    intafacedCode: 'trade.venue.not_offered',
    sent: false,
  }),
};

/** The way out for whoever isn't signed in. What is about this browser's account never leaves it, whatever asked. */
export const hereFetch: typeof fetch = async (input, init) => {
  const account = here.read();
  if (account === null && had === null) return globalThis.fetch(input, init);
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const body = init?.body;
  const question: Question = { method: init?.method ?? 'GET', url, body: typeof body === 'string' ? body : null };
  if (account === null) return isAbout(question, had!.address) ? reply(NOBODY) : globalThis.fetch(input, init);
  const who = body != null && typeof body !== 'string' ? 'nobody' : answersOf(question, account.address);
  if (who === 'our service') return globalThis.fetch(input, init);
  if (who === 'nobody') return reply(NOBODY);
  const answer = await (await exchange(account)).answer(question);
  init?.signal?.throwIfAborted();
  return reply(answer);
};
