/**
 * A page that stood open for long loads the version our server gives out now, when nobody would notice: it lies in the background, or nobody has touched it
 * for a while, and nothing in it is half done. What a reload would lose comes along, or keeps the page as it is. What looks and loads (`renewing.ts`) is
 * fetched after the first picture: no page is renewed in its first half hour.
 */
import { pageSession } from '../../features/session/page-session.ts';

const KEY = 'intafaced.next.renewed',
  GOOD_MS = 2 * 60_000;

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
/** What the page that comes next finds under each name. */
export function keep(scroll: unknown): boolean {
  try {
    const is = Object.fromEntries([...along].map(([name, take]) => [name, take()]).filter(([, one]) => one !== undefined));
    sessionStorage.setItem(KEY, JSON.stringify({ of: who(), at: Date.now(), is: { ...is, scroll } } satisfies Kept));
    return true;
  } catch {
    return false;
  }
}

const TEXT = 'textarea,[contenteditable],input:not([type=checkbox],[type=radio],[type=range])';
/** From here on this page renews itself. `quiet`: what the whole app knows of what is under way. */
export function renewsItself(quiet: () => boolean, load?: () => void): () => void {
  const gone = new AbortController(),
    /** The fields somebody wrote in, from the first moment on. */
    written = new Set<HTMLElement>();
  const wrote = ({ target }: Event): void => {
    if (target instanceof HTMLElement && target.matches(TEXT)) written.add(target);
  };
  addEventListener('input', wrote, { capture: true, passive: true, signal: gone.signal });
  // Without it the page stays as old as it is.
  void import('./renewing.ts').then((is) => gone.signal.aborted || is.renewing(quiet, written, gone.signal, load)).catch(() => undefined);
  return () => gone.abort();
}
