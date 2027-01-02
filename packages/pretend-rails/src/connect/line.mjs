/** One question to a partner over its own interface, and its answer.
 *
 * Only two things can come of it: an answer that the partner gave, or `Unknown`. Whoever gets `Unknown` knows nothing about what became of the money. */

import { parseUnits } from 'viem/utils';

/** No answer, or none that says what happened. It never means no. */
export class Unknown extends Error {}

/** So long a partner has for an answer. What comes later is found by asking again. */
const WAITS_MS = 20_000;

/** Until a partner is approved there is nobody else to talk to: a stand-in on this computer, and no address of a real one. */
export function onlyHere(origin) {
  const url = new URL(origin);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.href !== `${url.origin}/`)
    throw new Error('This connection is switched off: it talks only to a stand-in on this computer');
  return url.origin;
}

/** Numbers stay the digits that were sent. As a `number` an amount could lose its last one. */
export const read = (text) => JSON.parse(text, (_, value, { source }) => (typeof value === 'number' ? source : value));
/** An amount in the smallest unit, from digits with at most `places` after the point. What doesn't fit exactly is no amount: `parseUnits` would round. */
export function unitsOf(text, places) {
  const [, whole, part = ''] = /^(-?\d{1,15})(?:\.(\d{1,30}))?$/.exec(String(text)) ?? [];
  if (whole === undefined || /[1-9]/.test(part.slice(places))) throw new Unknown('an amount that can’t be read');
  return parseUnits(`${whole}.${part.slice(0, places)}`, places);
}
export const textOf = (units, places) => {
  const digits = String(units < 0n ? -units : units).padStart(places + 1, '0');
  return `${units < 0n ? '-' : ''}${digits.slice(0, digits.length - places)}${places ? `.${digits.slice(-places)}` : ''}`;
};
/** An amount as a JSON number, digit by digit as it is written here. */
export const number = (text) => JSON.rawJSON(text);

/**
 * What a partner calls things. The format files use plain words; the partner's own come from a private file, because its paths and headers alone
 * say who it is, and this code is public. A word that isn't in the file stays as it is.
 * `names`: fields and headers. `values`: words that stand as a value. `paths`.
 */
export function tongue({ names = {}, values = {}, paths = {} } = {}) {
  const back = (map) => {
    const turned = Object.fromEntries(Object.entries(map).map(([ours, theirs]) => [theirs, ours]));
    // Two of our words for one of theirs: its answer could mean either.
    if (Object.keys(turned).length !== Object.keys(map).length) throw new Error('Two words have the same meaning');
    return turned;
  };
  const change = (given, keys, words) => {
    if (Array.isArray(given)) return given.map((one) => change(one, keys, words));
    if (given !== null && typeof given === 'object' && !JSON.isRawJSON(given))
      return Object.fromEntries(Object.entries(given).map(([key, value]) => [keys[key] ?? key, change(value, keys, words)]));
    return typeof given === 'string' && Object.hasOwn(words, given) ? words[given] : given;
  };
  const [namesBack, valuesBack] = [back(names), back(values)];
  return {
    say: (given) => change(given, names, values),
    hear: (given) => change(given, namesBack, valuesBack),
    header: (name) => names[name] ?? name,
    path: (path) => paths[path] ?? path,
  };
}

/** @param {{ origin: string, fetch?: typeof fetch }} where */
export function line({ origin, fetch: ask = fetch }) {
  const at = onlyHere(origin);
  /** `raw`: the body exactly as it was signed. */
  return async ({ method, path, headers, raw }) => {
    let reply;
    let text;
    try {
      // A connection of its own for every question: a resting one can close just as it is used again, and that reads like a lost answer.
      const head = { ...headers, connection: 'close', ...(raw ? { 'content-type': 'application/json' } : {}) };
      reply = await ask(at + path, {
        method,
        headers: head,
        body: raw || undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(WAITS_MS),
      });
      text = await reply.text();
    } catch (cause) {
      throw new Unknown('no answer', { cause });
    }
    // What a machine in between says about a broken partner isn't the partner's word.
    if (reply.status >= 500) throw new Unknown(`answered with ${reply.status}`);
    try {
      return { status: reply.status, said: read(text) };
    } catch (cause) {
      throw new Unknown('an answer that can’t be read', { cause });
    }
  };
}
