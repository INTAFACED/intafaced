/** What looks whether an old page may load itself again, and does it (`renews.ts`). Fetched after the first picture. */
import { isNewer } from '../../app/newer.ts';
import { mayStartAgain } from '../../app/stopped.ts';
import { cameAlong, isHeld, keep } from './renews.ts';
import { seen } from './rest.ts';

const MINUTE = 60_000,
  /** A younger page is left alone, so this can never go round in circles. */
  OLD_MS = 30 * MINUTE,
  /** So long without a hand on it, with the page in sight. */
  STILL_MS = 15 * MINUTE,
  /** The same with the page out of sight. */
  HIDDEN_MS = MINUTE,
  LOOK_MS = 20_000,
  ASK_MS = 10 * MINUTE;

// ---------------------------------------------------------------- how far each list was pushed up
type Scrolled = readonly (readonly [way: readonly number[], top: number, left: number])[];
const root = (): HTMLElement | null => document.getElementById('root');
function scrolled(): Scrolled {
  const from = root();
  return [...(from?.querySelectorAll('*') ?? [])]
    .filter((el) => (el.scrollTop > 0 || el.scrollLeft > 0) && seen(el))
    .map((el) => {
      const way: number[] = [];
      for (let at: Element | null = el; at && at !== from; at = at.parentElement)
        way.unshift([...(at.parentElement?.children ?? [])].indexOf(at));
      return [way, el.scrollTop, el.scrollLeft] as const;
    });
}
/** A list is pushed up once it is long enough for it. A hand on the page ends that. */
function pushUp(over: AbortSignal): void {
  let left = (cameAlong('scroll') as Scrolled | undefined) ?? [];
  const until = Date.now() + 10_000;
  const step = (): void => {
    if (over.aborted) return;
    left = left.filter(([way, top, x]) => {
      const el = way.reduce<Element | undefined>((at, i) => at?.children[i], root() ?? undefined);
      if (!el || el.scrollHeight - el.clientHeight < top || el.scrollWidth - el.clientWidth < x) return true;
      el.scrollTop = top;
      el.scrollLeft = x;
      return false;
    });
    if (left.length && Date.now() < until) setTimeout(step, 250);
  };
  step();
}

// ---------------------------------------------------------------- whether something is half done
const wroteIn = (el: HTMLElement): boolean => el.isConnected && !!((el as Partial<HTMLInputElement>).value ?? el.textContent);
const films = (): boolean => [...document.querySelectorAll('video')].some((one) => one.srcObject !== null);
/** Nothing in the page would be missed. */
const nothingBegun = (written: ReadonlySet<HTMLElement>): boolean =>
  ![...written].some(wroteIn) && !films() && !document.fullscreenElement && !isHeld();

const TOUCHES = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'input'] as const;
/** `written`: the fields somebody wrote in. It ends with `gone`. */
export function renewing(quiet: () => boolean, written: Set<HTMLElement>, gone: AbortSignal, load = (): void => location.reload()): void {
  const touch = new AbortController(),
    options = { capture: true, passive: true, signal: gone } as const;
  let touched = Date.now(),
    hidden = document.hidden ? Date.now() : null,
    asked = 0,
    asking = false;
  const touches = (): void => {
    touched = Date.now();
    touch.abort();
  };
  for (const name of TOUCHES) addEventListener(name, touches, options);
  const may = (since = hidden): boolean => {
    const now = Date.now();
    if (now - performance.timeOrigin < OLD_MS || now - touched < HIDDEN_MS) return false;
    return (now - touched >= STILL_MS || (since !== null && now - since >= HIDDEN_MS)) && nothingBegun(written) && quiet();
  };
  // Whoever serves the page and wants to load it anew asks first (`tooling/beta/beta-front.mjs`, when somebody's first dollars came).
  addEventListener(
    'intafaced:may-load-anew',
    (asks) => {
      if (!nothingBegun(written) || !quiet()) asks.preventDefault();
    },
    { signal: gone },
  );
  const look = async (): Promise<void> => {
    for (const el of written) if (!wroteIn(el)) written.delete(el);
    if (asking || !may() || Date.now() - asked < ASK_MS) return;
    asking = true;
    asked = Date.now();
    const newer = await isNewer();
    asking = false;
    // A hand, or an order, can have come in the meantime.
    if (!newer || gone.aborted || !may() || !mayStartAgain() || !keep(scrolled())) return;
    load();
  };
  const turn = (): void => {
    hidden = document.hidden ? Date.now() : null;
    // A phone that slept for days ran nothing of this. Nobody has touched the page yet.
    if (!hidden) void look();
  };
  document.addEventListener('visibilitychange', turn, { signal: gone });
  const every = setInterval(() => void look(), LOOK_MS);
  pushUp(touch.signal);
  gone.addEventListener('abort', () => {
    touch.abort();
    clearInterval(every);
  });
}
