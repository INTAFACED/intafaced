// Plays a list of presses again, for shorten.mjs, which writes one small file for each list: one rule of rules.ts, and `again` with the presses.
// Bombadil's own shrinker leaves out what can't be pressed at that very moment and ends with the last press. So a page that is a little behind made a long
// list go astray, and a fault that only counts after ten seconds was lost with every press taken away. Here each press gets a moment to become possible,
// and after the last one the page stays open for as long as something is still undecided.
import { extract, registerCustomAction, actions as offers, type ActionTemplate, type Fingerprint } from '@antithesishq/bombadil/browser';
import type { Tree } from '@antithesishq/bombadil/actions';
import { clicks } from '@antithesishq/bombadil/browser/defaults/actions';
import { agree, settle, steps } from './moves.ts';

type Press = { Click?: At; DoubleClick?: At; Hover?: At; MouseDrag?: { from: Point; to: Point; steps: number; delayMillis: number } };
type Point = { x: number; y: number };
type At = { fingerprint: Fingerprint; point: Point };

/** What is wrong at this moment and not yet for long enough to count. */
const page = extract((state) => ({
  now: Date.now(),
  soon: state.window.__truth?.soon ?? [],
  // rules.ts writes both down at each look.
  behind: Object.entries(JSON.parse(state.window.sessionStorage.getItem('bombadil') ?? '{}'))
    .filter(([, one]) => (one as { at: number | null }).at !== null)
    // The size on a page and the list on Home belong to one rule.
    .map(([name]) => (name === 'sizes' ? 'positions' : name)),
  waits: Object.keys(state.window.__waits?.() ?? {}).length,
  ready: !!state.window.__truth,
  canGoBack: state.window.navigation?.canGoBack ?? true,
}));
const over = registerCustomAction('it is over', async (_document, window) => {
  await window.fetch('/__world/over', { method: 'POST', body: '{}' });
});

const leaves = <T>(tree: Tree<T>): T[] => ('value' in tree ? [tree.value] : tree.branches.flatMap(([, one]) => leaves(one)));
const called = (f: Fingerprint) => f.accessibleName ?? f.textContent ?? '';
/** A trace leaves out what is empty. */
const exact = (f: Fingerprint) =>
  JSON.stringify(
    Object.entries(f)
      .filter(([, value]) => value !== null && value !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
/** The same button with another number on it, or with other words behind "Review" and "Confirm". */
const like = (f: Fingerprint) =>
  JSON.stringify([
    f.tag,
    f.role,
    f.id,
    f.placeholder,
    f.structuralPath,
    called(f)
      .replace(/^(Review|Confirm).*/, '$1')
      .replace(/[-+−$%\d.,]*\d[-+−$%\d.,]*/g, '#'),
  ]);

/** `rule` is the one that was broken, `as` its name in `agrees` of rules.ts, if it has one, and `quiet` for how long nothing may come before it is over. */
export function again(list: ActionTemplate[], { rule, as = null, quiet }: { rule: string; as?: string | null; quiet: number }) {
  let [at, seen, since, began] = [0, 0, 0, 0];
  const possible = (one: ActionTemplate): ActionTemplate | null => {
    // With fewer presses before it there may be no page to go back to, and then it would leave the app and end the game.
    if (one === 'Back' && !page.current.canGoBack) return null;
    if (typeof one === 'string') return one;
    const { Click, DoubleClick, Hover, MouseDrag } = one as Press;
    if (MouseDrag) {
      const hold = steps.current.found.find((found) => found.is === 'hold')?.at.point;
      return hold ? { MouseDrag: { ...MouseDrag, from: hold, to: hold } } : null;
    }
    const wanted = (Click ?? DoubleClick ?? Hover)?.fingerprint;
    if (!wanted) return one;
    const there: At[] = [
      ...steps.current.found.map((found) => found.at),
      ...leaves(clicks.generate()).flatMap((found) => (found as Press).Click ?? []),
    ];
    const found = there.find((e) => exact(e.fingerprint) === exact(wanted)) ?? there.find((e) => like(e.fingerprint) === like(wanted));
    return found ? ({ [Object.keys(one)[0]!]: found } as ActionTemplate) : null;
  };
  /** A button that a whole order hangs on may take longer to come, and nobody presses it in the moment it does: what was written before counts by then. */
  const decides = (one: ActionTemplate) => {
    const { Click, DoubleClick, MouseDrag } = one as Press;
    return (
      !!MouseDrag ||
      /^(Review|Confirm|Close|Half|Hold|Reverse|Click to review)/.test(called((Click ?? DoubleClick)?.fingerprint ?? ({} as Fingerprint)))
    );
  };
  let paused = false;
  // What was written or asked for just before. Its review comes, even if it has to ask others first, and where it doesn't, the page missed it: a person
  // does it once more. A review that nobody asked for isn't waited for as long.
  let asked: ActionTemplate | null = null;
  let twice = false;
  // What is written into a page that is still opening is gone a moment later. So it has to stand there, with its buttons, for two moments.
  let stands = 0;
  let entering = false;
  // A sheet that still slides in carries its buttons along, so one is pressed where it was seen twice.
  let place = '';
  const moves = (one: ActionTemplate) => {
    const { Click, DoubleClick, MouseDrag } = one as Press;
    const was = place;
    place = JSON.stringify((Click ?? DoubleClick)?.point ?? MouseDrag?.from ?? null);
    return place !== 'null' && place !== was;
  };
  return offers(() => {
    const { now, soon, behind, waits, ready } = page.current;
    // The same look may be asked for twice.
    if (now !== seen) {
      [seen, since] = [now, since || now];
      began ||= now;
    }
    if (stands < 3 && now - began < (entering ? 8000 : 15_000)) {
      // At the door, where two people share the browser, there is little to press.
      const atDoor = !entering && steps.current.who === null;
      stands = ready && (atDoor || steps.current.found.length > 2) ? stands + 1 : 0;
      if (stands < 3) return [settle()];
      since = now;
    }
    for (; at < list.length; at++) {
      // Whoever signs in goes to the door first, whichever way led there the first time.
      const door = steps.current.found.find((found) => found.is === 'door')?.at;
      if ((list[at] as { Custom?: { name: string } }).Custom?.name === 'signs in' && steps.current.who === null && !steps.current.atDoor) {
        since ||= now;
        if (now - since < 5000) return door && !moves({ Click: door } as ActionTemplate) ? [{ Click: door } as ActionTemplate] : [settle()];
      }
      const next = possible(list[at]!);
      if (next && !paused && decides(list[at]!)) {
        paused = true;
        return [settle()];
      }
      if (next && moves(next) && now - since < 5000) return ['Wait'];
      if (next) {
        const one = list[at]!;
        [at, since, paused, place, twice] = [at + 1, 0, false, '', false];
        asked = decides(one) || /^write /.test((one as { Custom?: { name: string } }).Custom?.name ?? '') ? one : null;
        const own = (one as { Custom?: { name: string } }).Custom?.name;
        entering = own === 'signs in';
        if (next === 'Reload' || next === 'Back' || next === 'Forward' || own === 'sign-in ends' || entering) [stands, began] = [0, now];
        return [next];
      }
      // The same dollars went this way in an earlier try, so here the app asks for a yes that the first time didn't take.
      if (steps.current.wants && (list[at] as Press).MouseDrag && now - since < 5000) return [agree()];
      const waited = now - since;
      const wanted = decides(list[at]!);
      const once = wanted && asked && !twice && waited > 2500 ? possible(asked) : null;
      if (once) {
        twice = true;
        return [once];
      }
      if (waited < (wanted ? (asked ? 6000 : 1500) : 700)) return ['Wait'];
      [since, paused, asked, twice] = [now, false, null, false];
    }
    const undecided = soon.includes(rule) || (as !== null && behind.includes(as)) || (rule === 'waitingEnds' && waits > 0);
    return [now - since < (undecided ? 40_000 : quiet) ? settle() : over()];
  });
}
