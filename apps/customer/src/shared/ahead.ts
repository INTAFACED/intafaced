/**
 * The lists the app waits for that are the same for everybody: every market with its rules, the prices, which markets rest, whether the exchange is there,
 * our own pools. Public venue prices and market states (`PUBLIC_URLS`) need no sign-in at all and leave the instant the head script runs (`PUBLIC_NAME`),
 * completely separate from authenticated pre-fetches (`NAME`, which still wait for `auth.refresh` and check `mine === token`). The app takes each answer
 * once, also while it is still on its way. Whatever isn't there, failed, expired or was asked for another sign-in changes nothing: the app asks by itself.
 *
 * Nothing about a person belongs in either map. The app's code isn't there yet to hear that they signed out, took another wallet or moved money elsewhere.
 */
import { parsedResponse } from './together';

export const NAME = '__ifcAhead';
export const PUBLIC_NAME = '__ifcPublicAhead';
/** Public venue reads identical for every visitor and account — never sent with Authorization or user credentials. */
export const PUBLIC_URLS = ['/api/v1/venue/market-states', '/api/v1/venue/tickers'] as const;
const PUBLIC_SET: ReadonlySet<string> = new Set(PUBLIC_URLS);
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

interface PublicAhead {
  readonly at: number;
  readonly of: Record<string, Promise<unknown> | undefined>;
  readonly done?: Record<string, unknown>;
}

/** True when a strictly public venue read started in `<head>` is already parsed in RAM and still within `GOOD_MS`. */
export function hasReadyPublic(url: string): boolean {
  if (!PUBLIC_SET.has(url)) return false;
  const pub = (globalThis as { [PUBLIC_NAME]?: PublicAhead })[PUBLIC_NAME];
  return Boolean(pub?.done && Object.hasOwn(pub.done, url) && pub.done[url] != null && performance.now() - pub.at <= GOOD_MS);
}

/** The answer to exactly this question: public venue prices/states from `__ifcPublicAhead` (allowlisted), or authenticated desk reads under the exact same sign-in. */
export function takeAhead(url: string, token: string | undefined): Promise<Response | null> | undefined {
  if (PUBLIC_SET.has(url)) {
    const pub = (globalThis as { [PUBLIC_NAME]?: PublicAhead })[PUBLIC_NAME];
    const answer = pub?.of[url];
    if (pub && answer && performance.now() - pub.at <= GOOD_MS) {
      void answer.then(() => {
        delete pub.of[url];
        if (pub.done) delete pub.done[url];
      });
      return answer.then((body) => (body ? parsedResponse({ status: 200, body, id: null }) : null));
    }
  }
  const ahead = (globalThis as { [NAME]?: Ahead })[NAME];
  const answer = ahead?.of[url];
  if (!ahead || !answer || !token || performance.now() - ahead.at > GOOD_MS) return undefined;
  const here = Promise.all([ahead.who, answer]);
  // Whoever asks the same while it is on its way shares it, as in `together.ts`. The next one asks anew.
  if (url !== STATUS || ahead.statusTaken) void here.then(() => void delete ahead.of[url]);
  else ahead.statusTaken = true;
  return here.then(([mine, body]) => (mine === token && body ? parsedResponse({ status: 200, body, id: null }) : null));
}
