/**
 * The lists the desk waits for that are the same for everybody: every market with its rules, the prices, which markets rest, whether the exchange is there,
 * our own pools. They are long, and left only once the page's code ran. Now the head script (`app/boot.ts`) asks for them as soon as our server has said
 * that somebody is signed in, in the very words the app uses. The app takes each answer once, for the same words and the same sign-in, also while it is
 * still on its way. Whatever isn't there, failed or was asked for another sign-in changes nothing: the app asks by itself, as before.
 *
 * Nothing about a person belongs in here. The app's code isn't there yet to hear that they signed out, took another wallet or moved money elsewhere.
 */
import { parsedResponse } from './together';

export const NAME = '__ifcAhead';
/** An answer older than this is asked for anew: there are prices among them. */
export const GOOD_MS = 5_000;
/** The app asks for this twice at its start: once to show it, once before it reads the own account. */
export const STATUS = '/api/v1/venue/status';

interface Ahead {
  /** The sign-in they were asked with. */
  readonly who: Promise<string | null>;
  at: number;
  readonly of: Record<string, Promise<unknown> | undefined>;
  statusTaken?: true;
}

/** The answer to exactly this question under exactly this sign-in. */
export function takeAhead(url: string, token: string | undefined): Promise<Response | null> | undefined {
  const ahead = (globalThis as { [NAME]?: Ahead })[NAME];
  const answer = ahead?.of[url];
  if (!ahead || !answer || !token || performance.now() - ahead.at > GOOD_MS) return undefined;
  const here = Promise.all([ahead.who, answer]);
  // Whoever asks the same while it is on its way shares it, as in `together.ts`. The next one asks anew.
  if (url !== STATUS || ahead.statusTaken) void here.then(() => void delete ahead.of[url]);
  else ahead.statusTaken = true;
  return here.then(([mine, body]) => (mine === token && body ? parsedResponse({ status: 200, body, id: null }) : null));
}
