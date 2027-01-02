/**
 * A page that stood open for long loads the version our server gives out now, when nobody would notice: it lies in the background, or nobody has touched it
 * for a while, and nothing in it is half done. What a reload would lose comes along, or keeps the page as it is.
 */
import { isNewer } from '../../app/newer.ts';
import { mayStartAgain } from '../../app/stopped.ts';
import { pageSession } from '../../features/session/page-session.ts';
import { seen } from './rest.ts';

const MINUTE = 60_000,
  /** A younger page is left alone, so this can never go round in circles. */
  OLD_MS = 30 * MINUTE,
  /** So long without a hand on it, with the page in sight. */
  STILL_MS = 15 * MINUTE,
  /** The same with the page out of sight. */
  HIDDEN_MS = MINUTE,
  LOOK_MS = 20_000,
  ASK_MS = 10 * MINUTE,
  KEY = 'intafaced.next.renewed',
  GOOD_MS = 2 * MINUTE;

const reasons = new Set<() => boolean>();
/** Whoever holds something that a reload would lose says so, for as long as `holds` answers yes. What it returns takes that back. */
export function staysFor(holds: () => boolean): () => void {
  reasons.add(holds);
  return () => void reasons.delete(holds);
}
/** Somebody does right now. */
export const isHeld = (): boolean => [...reasons].some((holds) => holds());
const along = new Map<string, () => unknown>();
/** What comes along to the next page, under that name. `undefined`: nothing. */
export function takesAlong(name: string, take: () => unknown): () => void {
  along.set(name, take);
  return () => void (along.get(name) === take && along.delete(name));
}

interface Kept {
  readonly of: string | null;
  readonly at: number;
  readonly is: Record<string, unknown>;
}
const who = (): string | null => pageSession.getState().session?.userId ?? null;
let came: Kept | null | undefined;
/** What the page before this one left under that name: once, and only for the same person. */
export function cameAlong(name: string): unknown {
  if (came === undefined) {
    try {
      came = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Kept | null;
      sessionStorage.removeItem(KEY);
    } catch {
      came = null;
    }
  }
  if (!came?.is || came.of !== who() || Date.now() - came.at > GOOD_MS) return undefined;
  const one = came.is[name];
  delete came.is[name];
  return one;
}
function keep(): boolean {
  try {
    const is = Object.fromEntries([...along].map(([name, take]) => [name, take()]).filter(([, one]) => one !== undefined));
    sessionStorage.setItem(KEY, JSON.stringify({ of: who(), at: Date.now(), is: { ...is, scroll: scrolled() } } satisfies Kept));
    return true;
  } catch {
    return false;
  }
}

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
const written = new Set<HTMLElement>();
const TEXT = 'textarea,[contenteditable],input:not([type=checkbox],[type=radio],[type=range])';
const wroteIn = (el: HTMLElement): boolean => el.isConnected && !!((el as Partial<HTMLInputElement>).value ?? el.textContent);
const films = (): boolean => [...document.querySelectorAll('video')].some((one) => one.srcObject !== null);
/** Nothing in the page would be missed. */
const nothingBegun = (): boolean => ![...written].some(wroteIn) && !films() && !document.fullscreenElement && !isHeld();

const TOUCHES = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'input'] as const;
/** From here on this page renews itself. `quiet`: what the whole app knows of what is under way. */
export function renewsItself(quiet: () => boolean, load = (): void => location.reload()): () => void {
  const gone = new AbortController(),
    touch = new AbortController(),
    options = { capture: true, passive: true, signal: gone.signal } as const;
  let touched = Date.now(),
    hidden = document.hidden ? Date.now() : null,
    asked = 0,
    asking = false;
  const touches = (e: Event): void => {
    touched = Date.now();
    touch.abort();
    if (e.type === 'input' && e.target instanceof HTMLElement && e.target.matches(TEXT)) written.add(e.target);
  };
  for (const name of TOUCHES) addEventListener(name, touches, options);
  const may = (since = hidden): boolean => {
    const now = Date.now();
    if (now - performance.timeOrigin < OLD_MS || now - touched < HIDDEN_MS) return false;
    return (now - touched >= STILL_MS || (since !== null && now - since >= HIDDEN_MS)) && nothingBegun() && quiet();
  };
  const look = async (): Promise<void> => {
    for (const el of written) if (!wroteIn(el)) written.delete(el);
    if (asking || !may() || Date.now() - asked < ASK_MS) return;
    asking = true;
    asked = Date.now();
    const newer = await isNewer();
    asking = false;
    // A hand, or an order, can have come in the meantime.
    if (!newer || gone.signal.aborted || !may() || !mayStartAgain() || !keep()) return;
    load();
  };
  const turn = (): void => {
    hidden = document.hidden ? Date.now() : null;
    // A phone that slept for days ran nothing of this. Nobody has touched the page yet.
    if (!hidden) void look();
  };
  document.addEventListener('visibilitychange', turn, { signal: gone.signal });
  const every = setInterval(() => void look(), LOOK_MS);
  pushUp(touch.signal);
  return () => {
    gone.abort();
    touch.abort();
    clearInterval(every);
  };
}
