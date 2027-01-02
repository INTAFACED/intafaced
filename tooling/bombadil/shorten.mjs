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

const DOES = /^(review|confirm|close|half|hold|reverse|cancel|buy|sell|long|short|market|limit|change|move|set|withdraw|send|pay)\b/i;
/** Weather, whole orders and the buttons of a trade. Typing, scrolling and looking around rarely matter. */
export const likely = (list) =>
  list.filter((action) => {
    const [[kind, it]] = typeof action === 'string' ? [[action, null]] : Object.entries(action);
    if (kind === 'Click' || kind === 'DoubleClick') return DOES.test(it.fingerprint.accessible_name ?? it.fingerprint.text_content ?? '');
    return kind === 'Custom' || kind === 'MouseDrag';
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
 * more of it, until the fault is there. Then parts of it are left out, smaller and smaller ones, for as long as it stays. `play(list)` answers with the
 * presses that were really made until the fault was there, or null. `left()` says whether there is time for one more. `guess` leaves out at once what
 * probably has nothing to do with it, and counts only if the fault is still there.
 */
export async function shorten(list, play, left, guess = (some) => some) {
  let best = null;
  const sizes = [...new Set([0, 4, 10, 25, 60, list.length].filter((n) => n <= list.length))];
  for (const n of [...sizes, list.length]) {
    if (!left()) return best;
    best = await play(list.slice(list.length - n));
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
