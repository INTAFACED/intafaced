// Makes the list of presses that led to a fault short. Which lists to try stands here, without a browser; how one is played stands in again.ts.
const camel = (text) => text.replace(/_(\w)/g, (_, c) => c.toUpperCase());
const renamed = (o) => Object.fromEntries(Object.entries(o ?? {}).map(([name, value]) => [camel(name), value]));

/** An action as a trace tells it, in the words of a specification, which may do it again. */
export function asked(action) {
  if (typeof action === 'string') return action;
  const [[kind, it]] = Object.entries(action);
  if (kind === 'Custom') return { Custom: { name: it.name, args: it.arguments ?? it.args ?? [] } };
  if (kind === 'Click' || kind === 'DoubleClick' || kind === 'Hover')
    return { [kind]: { fingerprint: renamed(it.fingerprint), point: it.point } };
  // Only a pattern can say one text exactly.
  if (kind === 'TypeText') return { TypeText: { text: { Regexp: it.text.replace(/[\\.+*?()|[\]{}^$#&\-~]/g, '\\$&') } } };
  if (kind === 'PressKey') return { PressKey: { code: it.code, ...it.modifiers } };
  return { [kind]: renamed(it) };
}
const WAITS = /^(wait a moment|it is over)$/;
const isWait = (action) => action === null || action === 'Wait' || WAITS.test(action.Custom?.name ?? '');
/** What somebody did up to a state, without the waits: playing it again waits by itself, for as long as it takes. */
export const pressed = (states, upTo) => states.filter((s) => s.index <= upTo && !isWait(s.metadata.action)).map((s) => s.metadata.action);

const DOES = /^(review|confirm|close(?! (this|search))|half|hold|reverse|cancel|buy|sell|max|\d+%|click to review)|\d×(long|short)/i;
const WRITES = /^(write|fill|answer)\b/;
const WHO = /^(signs in|sign-in ends)$/;
const nameOf = (action) => {
  const [[kind, it]] = typeof action === 'string' ? [[action, null]] : Object.entries(action);
  if (kind === 'Click' || kind === 'DoubleClick') return it.fingerprint.accessible_name ?? it.fingerprint.text_content ?? '';
  return null;
};
const named = (words) => (action) => words.test(nameOf(action) ?? '');
const does = (words) => (action) => words.test(action.Custom?.name ?? '');
/** What an order, a transfer or a change of person is made of. */
const KINDS = [
  (action) => !!action.MouseDrag || action.PressKey?.code === 13 || named(/^(confirm|hold)/i)(action),
  named(/^(review|click to review|close(?! (this|search))|half|reverse|cancel)/i),
  (action) => does(WRITES)(action) || named(/^(max|\d+%)/i)(action),
  // The market it was in, which may have been chosen long before: in another one the same order may only make a trade smaller.
  named(/^[A-Z0-9]+-PERP\b|[A-Z]{2,}[\d.,]+[+\u2212-][\d.,]+%$|\d×(long|short)/i),
  named(/^(buy|sell)\b/i),
  does(/^signs in$/),
  (action) => does(/^sign-in ends$/)(action) || named(/^sign out$/i)(action),
  named(/^(trading account|your account|account and security)/i),
];
/** The last `n` of each kind, in their order. */
export const core = (list, n = 1) => {
  const kept = new Set(KINDS.flatMap((is) => list.flatMap((action, i) => (is(action) ? [i] : [])).slice(-n)));
  return list.filter((_, i) => kept.has(i));
};
/** What sends something: whole orders and transfers, and the buttons of a trade. Typing, weather and looking around rarely matter. */
export const likely = (list) =>
  list.filter((action) => {
    const name = nameOf(action);
    if (name !== null) return DOES.test(name);
    return !!action.MouseDrag || WRITES.test(action.Custom?.name ?? '') || WHO.test(action.Custom?.name ?? '');
  });

/**
 * The state in which a fault began: a rule with a clock is broken seconds after the press that did it, and whatever was pressed in between has nothing to
 * do with it. `wrong(state)` says whether what the rule judges is wrong already.
 */
export function beganAt(states, at, wrong) {
  let i = states.findIndex((s) => s.index === at);
  while (i > 0 && wrong(states[i - 1])) i--;
  return states[i]?.index ?? at;
}

/**
 * Most faults come from the last few presses, and a long list goes another way more easily than a short one. So the end alone is played first, then more and
 * more of it, until the fault is there. `lists` are those of all the games that met it. Then parts of it are left out, smaller and smaller ones, for as long as it stays. `play(list)` answers with the
 * presses that were really made until the fault was there, or null. `left()` says whether there is time for one more. `guess` leaves out at once what
 * probably has nothing to do with it, and counts only if the fault is still there. `kinds(list, n)` keeps the last `n` of each kind (core).
 */
export async function shorten(lists, play, left, guess = (some) => some, kinds = (some) => some) {
  let best = null;
  const end = (all, n) => all.slice(Math.max(0, all.length - n));
  // Another game may have got there by a way that is easier to go again, so the short ends of all of them come before the long ones of any.
  const ways = [
    () => [],
    (list) => end(guess(list), 3),
    (list) => kinds(list, 1),
    (list) => end(list, 4),
    (list) => end(guess(list), 6),
    (list) => kinds(list, 2),
    (list) => end(list, 10),
    (list) => end(guess(list), 12),
    (list) => end(list, 25),
    (list) => end(list, 60),
    (list) => list,
  ].flatMap((way) => lists.map(way));
  // The whole of one gets a second chance, everything else is tried once.
  for (const way of [...new Map(ways.map((one) => [JSON.stringify(one), one])).values(), ...lists]) {
    if (!left()) return best;
    best = await play(way);
    if (best) break;
  }
  if (!best) return null;
  const guessed = guess(best);
  if (guessed.length < best.length && left()) best = (await play(guessed)) ?? best;
  for (let size = Math.ceil(best.length / 2); best.length;) {
    let less = false;
    // From the front: what made the fault stands at the end.
    for (let from = 0; from < best.length;) {
      if (!left()) return best;
      const got = await play([...best.slice(0, from), ...best.slice(from + size)]);
      if (got && got.length < best.length) [best, less] = [got, true];
      else from += size;
    }
    if (size === 1 && !less) return best;
    size = Math.max(1, Math.min(Math.ceil(size / 2), best.length));
  }
  return best;
}
