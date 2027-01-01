/** The way to the service, and to Hyperliquid's public prices. Amounts are text and whole numbers here, never floats. */
import { formatAmount, mul, parseAmount } from '@intafaced/money-math';

export const ONE = parseAmount('1');
/** Money as the whole page writes it: text in, whole numbers in between, text out. */
export const D = {
  of: (text) => parseAmount(String(text)),
  say: formatAmount,
  /** Cut as well. */
  mul: (a, b) => mul(a, b, 'floor'),
  /** Cut, never rounded up. */
  trim: (v, places) => v - (v % 10n ** BigInt(18 - places)),
  /** Dollars divided by a price, or by a size. */
  per: (a, b) => (a * ONE) / b,
};
export const now = () => Date.now();

const AWAY = 'INTAFACED can’t be reached right now. Try again in a moment.';
const SHUT = 'Your sign-in to this page has ended. Load the page again, and it lets you in.';
/** The session that speaks now. Only in this tab, and gone when it is closed or loaded again. */
let token = null;
export const setToken = (t) => (token = t);
const ended = new Set();
/** Tells who listens which session the service no longer knows. */
export const onEnd = (f) => ended.add(f);

let shut = false;
/** Whether only loading the page again helps. */
export const isShut = () => shut;

/** `as`: the session that asks. What was begun for one wallet goes on for that wallet, also when another one speaks by now. */
export async function api(method, path, body, headers = {}, as = token) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(as ? { authorization: `Bearer ${as}` } : {}), ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}),
      redirect: 'manual',
      signal: AbortSignal.timeout(120_000),
    });
  } catch {
    throw new Error(AWAY);
  }
  // The service never sends anybody elsewhere. A door in front of it does, once a visitor's time there is over, and trying again won't help.
  if (res.type === 'opaqueredirect') {
    shut = true;
    throw new Error(SHUT);
  }
  const answer = await res.json().catch(() => null);
  if (res.ok && answer !== null) return answer;
  // Without a refusal of its own, somebody in front of the service answered: it is away.
  if (!answer?.error) throw new Error(AWAY);
  const { code, message, details } = answer.error;
  if (code === 'session.required') for (const f of ended) f(as);
  throw Object.assign(new Error(message), { code, details });
}

let config = null;
/** What the service runs with. Asked again until it answered once. */
export const settings = async () => (config ??= await api('GET', '/v1/config'));
/** Whether the exchange is one of our own that plays Hyperliquid, with money that isn't real. The frame asks for the settings before it draws a room. */
export const isPractice = () => config?.practice === true;
/** The most of the app fee that a leader gives out, in thousandths of a percent. Whoever the owner gave another part reads it once they signed in. */
export const leaderShareMax = () => config?.leaderShareMax ?? 0;
/** Whether members join and trade in INTAFACED's app, and not on this page. */
export const inApp = () => Boolean(config?.appUrl);
/** The link into a group. Without a code: only to where members trade. With the mark of a post, the leader sees how many came by that post. */
export const linkTo = (code, post) =>
  inApp()
    ? new URL(code ? `/join/${encodeURIComponent(code)}` : '/', config.appUrl).href
    : `${location.origin}/#invite=${code}${post ? `&post=${post}` : ''}`;

/** Who paid and who counted, as it really was: in practice that isn't Hyperliquid. `first`: at the beginning of a sentence. */
export const exchange = (first = false) => (isPractice() ? `${first ? 'T' : 't'}he exchange` : 'Hyperliquid');

/** What the page asks Hyperliquid itself: prices, the markets, what an address pays there, and to allow a trading key. */
export async function venue(path, body) {
  const { venueUrl } = await settings();
  const res = await fetch(venueUrl + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`${exchange(true)} doesn’t answer right now. Try again in a moment.`);
  return res.json();
}
