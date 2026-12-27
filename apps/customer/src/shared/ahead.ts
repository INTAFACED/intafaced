/**
 * What the desk shows first, asked for while its code is still on the way. Every one of these questions left only once that code ran, in four rounds, each
 * after the answers of the one before, and the desk was drawn anew after each. Now the head script (`app/boot.ts`) asks as soon as our server has said who
 * this is, with that sign-in and in the very words the app uses. The app takes each answer once, for the same words and the same sign-in, also while it is
 * still on its way. Whatever isn't there, failed or was asked for another sign-in changes nothing: the app asks by itself, as before.
 *
 * What somebody has is added up from many of these answers, so those are one set, from one moment. The app gets all of them or none: a balance from before
 * a transfer beside an account from after it would count the same money twice.
 */
import { parsedResponse } from './together';

export const NAME = '__ifcAhead';
/** An answer older than this is asked for anew, as with `primed` in `api.ts`. */
export const GOOD_MS = 10_000;
/** The app asks for an account again after this long (`VENUE_POLL_MS`). The set isn't begun any later than this before its end, so none of it stays behind alone. */
const AGAIN_MS = 2_000;
/** Longer than this the rest of an account doesn't wait for one slow answer of the set: the app asks for all of it. */
const WAIT_MS = 1_000;

/** The app asks for this twice at its start: once to show it, once before it reads the own account. */
export const STATUS = '/api/v1/venue/status';

interface Answer {
  readonly status: number;
  readonly body?: unknown;
}
interface Ahead {
  /** The sign-in they were asked with. */
  readonly who: Promise<string | null>;
  at: number;
  readonly of: Record<string, Promise<Answer | null> | undefined>;
  /** What the app asked by itself already: somebody who comes back is known here, with their wallet, before our server has said it. */
  readonly gone: Record<string, true>;
  /** What is added up to what somebody has, and whether all of it came. */
  readonly sum: Record<string, true>;
  whole: Promise<boolean>;
  begun?: true;
  statusTaken?: true;
}

const page = globalThis as { [NAME]?: Ahead };
/** The answer to exactly this question under exactly this sign-in. */
export function takeAhead(url: string, token: string | undefined): Promise<Response | null> | undefined {
  const ahead = page[NAME];
  if (!ahead || !token) return undefined;
  const summed = ahead.sum[url] === true;
  if (performance.now() - ahead.at > (summed && !ahead.begun ? GOOD_MS - AGAIN_MS : GOOD_MS)) return undefined;
  const answer = ahead.of[url];
  if (!answer) {
    ahead.gone[url] = true;
    // one of the set is asked for again: what is left of it is older than that answer will be
    if (summed) for (const one of Object.keys(ahead.sum)) delete ahead.of[one];
    return undefined;
  }
  if (summed && !ahead.begun) {
    ahead.begun = true;
    ahead.whole = Promise.race([ahead.whole, new Promise<false>((go) => setTimeout(go, WAIT_MS, false))]);
  }
  const here = Promise.all([ahead.who, summed ? ahead.whole.then((all) => (all ? answer : null)) : answer]);
  // Whoever asks the same while it is on its way shares it, as in `together.ts`. The next one asks anew.
  if (url !== STATUS || ahead.statusTaken) void here.then(() => void delete ahead.of[url]);
  else ahead.statusTaken = true;
  return here.then(([mine, said]) =>
    // dropped while it was on its way: something changed meanwhile
    page[NAME] === ahead && mine === token && said?.body !== undefined && (summed || said.status === 200)
      ? parsedResponse({ status: said.status, body: said.body, id: null })
      : null,
  );
}
/** Something was changed, here or elsewhere: what was read before it is no longer how things stand. */
export const dropAhead = (): void => void delete page[NAME];
