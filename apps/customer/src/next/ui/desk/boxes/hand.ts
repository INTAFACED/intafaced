/**
 * The hand on the desk: dragging a box, pulling an edge. It works on the page itself and not through React, so that nothing but
 * what moves is drawn while prices run. Only letting go changes the desk.
 */
import type { Id } from './layout.ts';
import type { Store } from './store.ts';
import { Glide } from './glide.ts';

export type What = { ids: readonly Id[]; name: string } | { kind: string; name: string };
type Moves = typeof import('./hand-moves.ts');
let moves: Moves | null = null;
/** They come with what else a press can need (`WAY_OUT`). */
export const bringsHand = (): Promise<void> => import('./hand-moves.ts').then((it) => void (moves = it));

export class Hand {
  root: HTMLElement | null = null;
  layer: HTMLElement | null = null;
  slots = new Map<string, HTMLElement>();
  readonly glide = new Glide();
  /** The keys mean this box from now on. `ring` shows it, for whoever works without a pointer. */
  go: (id: string | null, ring?: boolean) => void = () => {};
  /** The tab an arrow has just opened. Its row takes the keyboard when it comes up. */
  tabTo: Id | null = null;
  readonly store: Store;
  /** Lets go of what it holds, and nothing has changed. */
  stop: (() => void) | null = null;
  constructor(store: Store) {
    this.store = store;
  }

  drag(e: PointerEvent, what: What, done?: () => void): void {
    this.once(e, (it) => it.drag(this, e, what, done));
  }
  /** Both boxes follow the edge at once. */
  pull(e: PointerEvent, path: string, i: number, handle: HTMLElement): void {
    if (this.root && e.button === 0) e.preventDefault();
    this.once(e, (it) => it.pullEdge(this, e, path, i, handle));
  }
  /** Once it is known how. Whoever has let go by then wants nothing any more. */
  private once(e: PointerEvent, go: (it: Moves) => void): void {
    if (moves) return go(moves);
    const doc = this.root?.ownerDocument,
      over = new AbortController(),
      off = (): void => over.abort();
    for (const end of ['pointerup', 'pointercancel', 'pointerdown'])
      doc?.addEventListener(end, off, { capture: true, signal: over.signal });
    void bringsHand().then(() => {
      const held = !over.signal.aborted;
      off();
      if (held && moves) go(moves);
    }, off);
  }
}
