/**
 * The hand on the desk: dragging a box, pulling an edge. It works on the page itself and not through React, so that nothing but
 * what moves is drawn while prices run. Only letting go changes the desk.
 */
import { settle, pull, move, add, freeId, groupOf, type Id, type Node, type Rect, type Side, type Spot, stand } from './layout.ts';
import { knows } from './desks.ts';
import type { Store } from './store.ts';
import { boxOf, pointOf, sharpOf } from '../../../base/size.ts';

export type What = { ids: readonly Id[]; name: string } | { kind: string; name: string };
/** Every edge on a whole pixel of the screen: a box is as sharp at 84 % as at 100. */
const css = (el: HTMLElement, r: Rect): void => {
  const sharp = sharpOf(el.ownerDocument.defaultView ?? window),
    on = (v: number): number => Math.round(v * sharp) / sharp,
    x = on(r.x),
    y = on(r.y);
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
  el.style.width = `${on(r.x + r.w) - x}px`;
  el.style.height = `${on(r.y + r.h) - y}px`;
};
const inside = (r: Rect, x: number, y: number, more = 0): boolean =>
  x >= r.x - more && x <= r.x + r.w + more && y >= r.y - more && y <= r.y + r.h + more;
export const place = css;

export class Hand {
  root: HTMLElement | null = null;
  layer: HTMLElement | null = null;
  slots = new Map<string, HTMLElement>();
  /** The keys mean this box from now on. `ring` shows it, for whoever works without a pointer. */
  go: (id: string | null, ring?: boolean) => void = () => {};
  private store: Store;
  private stop: (() => void) | null = null;
  constructor(store: Store) {
    this.store = store;
  }

  /** Where the pointer means, and the desk as it would stand then. */
  aim(what: What, x: number, y: number): { spot: Spot; tree: Node; rect: Rect; onto: boolean } | null {
    const { desk } = this.store.read(),
      r = this.store.rect,
      know = this.store.know,
      now = stand(desk.tree, r, know);
    const isNew = 'kind' in what,
      id = isNew ? freeId([...Object.keys(desk.boxes), ...Object.keys(this.store.read().away)], what.kind) : what.ids[0]!;
    const all = isNew ? { ...desk.boxes, [id]: { kind: what.kind, link: 1 as const, market: null, chosen: undefined } } : desk.boxes,
      sees = knows(all, this.store.kinds);
    const tryIt = (spot: Spot): { spot: Spot; tree: Node; rect: Rect; onto: boolean } | null => {
      const tree = isNew ? add(desk.tree, id, spot, r, sees) : move(desk.tree, what.ids, spot, r, know);
      return tree && { spot, tree, rect: stand(tree, r, sees).groups.get(groupOf(tree, id)!.g)!, onto: 'onto' in spot };
    };
    if (x < -30 || y < -30 || x > r.w + 30 || y > r.h + 30) return null;
    const rim = 14,
      side: Side | null = x < rim ? 'left' : x > r.w - rim ? 'right' : y < rim / 2 ? 'above' : y > r.h - rim ? 'below' : null;
    if (side) {
      const t = tryIt({ desk: side });
      if (t) return t;
    }
    const edge = now.edges.find((e) => inside(e.rect, x, y, e.dir === 'row' ? 5 : 4));
    if (edge) {
      const t = tryIt({ path: edge.path, at: edge.i + 1 });
      if (t) return t;
    }
    for (const [g, b] of now.groups) {
      if (!inside(b, x, y, 2)) continue;
      const u = (x - b.x) / b.w,
        v = (y - b.y) / b.h,
        near = (
          [
            ['left', u],
            ['right', 1 - u],
            ['above', v],
            ['below', 1 - v],
          ] as [Side, number][]
        ).sort((a, c) => a[1] - c[1])[0]!;
      const head = y - b.y < 34 && b.h > 90,
        middle = near[1] > 0.27;
      const first: Spot[] = head || middle ? [{ onto: g }, { by: g, side: near[0] }] : [{ by: g, side: near[0] }, { onto: g }];
      const own = !isNew && groupOf(desk.tree, what.ids[0]!)?.g === g;
      if (own && (head || middle)) return null;
      for (const s of first) {
        const t = tryIt(s);
        if (t) return t;
      }
    }
    return null;
  }
  drag(e: PointerEvent, what: What, done?: () => void): void {
    const root = this.root,
      layer = this.layer;
    if (!root || !layer || e.button !== 0) return;
    this.stop?.();
    const doc = root.ownerDocument,
      from = pointOf(e),
      ids = 'ids' in what ? what.ids : [];
    let on = false,
      last: PointerEvent = e,
      frame = 0,
      aimed: ReturnType<Hand['aim']> = null,
      chip: HTMLElement | null = null,
      ghost: HTMLElement | null = null;
    const lines = doc.createElement('div'),
      win = doc.defaultView!;
    const start = (): void => {
      on = true;
      // A new box comes from the list above, and that list would lie over the desk.
      if (e.pointerType === 'mouse') (e.target as Element).closest<HTMLElement>('[popover]')?.hidePopover();
      root.dataset['drag'] = '';
      doc.documentElement.style.cursor = 'grabbing';
      chip = doc.createElement('div');
      chip.className = 'dragChip';
      chip.textContent = what.name;
      ghost = doc.createElement('div');
      ghost.className = 'landing';
      ghost.hidden = true;
      lines.className = 'landingLines';
      layer.append(lines, ghost, chip);
      for (const id of ids) this.slots.get(id)?.setAttribute('data-lifted', '');
      win.getSelection()?.removeAllRanges();
    };
    const paint = (): void => {
      frame = 0;
      const box = boxOf(root),
        at = pointOf(last),
        x = at.x - box.left,
        y = at.y - box.top;
      chip!.style.transform = `translate(${x + 12}px, ${y + 10}px)`;
      aimed = this.aim(what, x, y);
      ghost!.hidden = !aimed;
      chip!.dataset['no'] = aimed ? '' : 'no';
      lines.replaceChildren();
      if (!aimed) return;
      css(ghost!, aimed.rect);
      ghost!.dataset['onto'] = String(aimed.onto);
      ghost!.textContent = aimed.onto ? 'Tab' : `${aimed.rect.w} × ${aimed.rect.h}`;
      // The rest of the desk as it would stand, in hairlines: what is shown is what you get.
      const { desk } = this.store.read(),
        know = this.store.know,
        was = stand(desk.tree, this.store.rect, know).groups;
      const sees =
        'kind' in what
          ? knows(
              {
                ...desk.boxes,
                ...Object.fromEntries([
                  [freeId(Object.keys(desk.boxes), what.kind), { kind: what.kind, link: 1 as const, market: null, chosen: undefined }],
                ]),
              },
              this.store.kinds,
            )
          : know;
      const mine = groupOf(aimed.tree, ids[0] ?? '')?.g;
      for (const [g, r] of stand(aimed.tree, this.store.rect, sees).groups) {
        const b = was.get(g);
        if (g === mine || !b || (b.x === r.x && b.y === r.y && b.w === r.w && b.h === r.h)) continue;
        const line = doc.createElement('i');
        css(line, r);
        lines.append(line);
      }
    };
    const onMove = (m: PointerEvent): void => {
      last = m;
      const at = pointOf(m);
      if (!on && Math.hypot(at.x - from.x, at.y - from.y) < 5) return;
      if (!on) start();
      m.preventDefault();
      if (!frame) frame = win.requestAnimationFrame(paint);
    };
    const end = (): void => {
      this.stop = null;
      if (frame) win.cancelAnimationFrame(frame);
      doc.removeEventListener('pointermove', onMove, true);
      doc.removeEventListener('pointerup', up, true);
      doc.removeEventListener('pointercancel', end, true);
      doc.removeEventListener('keydown', key, true);
      if (!on) return;
      delete root.dataset['drag'];
      doc.documentElement.style.cursor = '';
      for (const id of ids) this.slots.get(id)?.removeAttribute('data-lifted');
      layer.replaceChildren();
    };
    const up = (u: PointerEvent): void => {
      const was = on;
      if (on) {
        last = u;
        if (frame) win.cancelAnimationFrame(frame);
        paint();
      }
      const to = aimed;
      end();
      if (!was) return;
      // The click that follows a drag isn't a press on what lies there now.
      const eat = (c: Event): void => {
        c.stopPropagation();
        c.preventDefault();
      };
      doc.addEventListener('click', eat, { capture: true, once: true });
      win.setTimeout(() => doc.removeEventListener('click', eat, true), 60);
      if (to) {
        if ('kind' in what) this.store.add(what.kind, {}, to.spot);
        else this.store.move(what.ids, to.spot);
      }
      done?.();
    };
    const key = (k: KeyboardEvent): void => {
      if (k.key === 'Escape') {
        k.preventDefault();
        k.stopPropagation();
        aimed = null;
        end();
      }
    };
    this.stop = end;
    doc.addEventListener('pointermove', onMove, true);
    doc.addEventListener('pointerup', up, true);
    doc.addEventListener('pointercancel', end, true);
    doc.addEventListener('keydown', key, true);
  }
  /** Both boxes follow the edge at once. */
  pull(e: PointerEvent, path: string, i: number, handle: HTMLElement): void {
    const root = this.root;
    if (!root || e.button !== 0) return;
    e.preventDefault();
    this.stop?.();
    const { desk } = this.store.read(),
      r = this.store.rect,
      know = this.store.know,
      from = settle(desk.tree, r.w, r.h, know),
      row = stand(from, r, know).edges.find((x) => x.path === path && x.i === i)?.dir === 'row';
    const doc = root.ownerDocument,
      win = doc.defaultView!,
      along = (p: PointerEvent): number => pointOf(p)[row ? 'x' : 'y'],
      start = along(e);
    let tree = from,
      last = start,
      frame = 0;
    const draw = (t: Node): void => {
      const s = stand(t, r, know);
      for (const [id, el] of this.slots) {
        const g = groupOf(t, id),
          b = g && s.groups.get(g.g);
        if (b) css(el, b);
      }
      for (const x of s.edges) {
        const h = root.querySelector<HTMLElement>(`[data-edge="${x.path}/${x.i}"]`);
        if (h) css(h, x.rect);
      }
    };
    const paint = (): void => {
      frame = 0;
      tree = pull(from, path, i, last - start, r, know);
      draw(tree);
    };
    const onMove = (m: PointerEvent): void => {
      last = along(m);
      if (!frame) frame = win.requestAnimationFrame(paint);
    };
    const end = (): void => {
      this.stop = null;
      if (frame) win.cancelAnimationFrame(frame);
      doc.removeEventListener('pointermove', onMove, true);
      doc.removeEventListener('pointerup', up, true);
      doc.removeEventListener('pointercancel', cancel, true);
      doc.removeEventListener('keydown', key, true);
      delete root.dataset['pull'];
      delete handle.dataset['held'];
    };
    const up = (u: PointerEvent): void => {
      last = along(u);
      if (last !== start) paint();
      end();
      if (tree !== from) this.store.edit('Size', (d) => ({ ...d, tree }));
    };
    const cancel = (): void => {
      end();
      draw(from);
    };
    const key = (k: KeyboardEvent): void => {
      if (k.key === 'Escape') {
        k.preventDefault();
        k.stopPropagation();
        cancel();
      }
    };
    this.stop = cancel;
    root.dataset['pull'] = row ? 'row' : 'col';
    handle.dataset['held'] = '';
    doc.addEventListener('pointermove', onMove, true);
    doc.addEventListener('pointerup', up, true);
    doc.addEventListener('pointercancel', cancel, true);
    doc.addEventListener('keydown', key, true);
  }
}
/** Boxes glide to a new place in 160 ms. The desk already stands; only the picture catches up. */
export function glide(el: HTMLElement, was: Rect, now: Rect): void {
  if (el.ownerDocument.defaultView?.matchMedia('(prefers-reduced-motion:reduce)').matches) return;
  const sx = was.w / now.w,
    sy = was.h / now.h,
    scale = sx > 0.45 && sx < 2.2 && sy > 0.45 && sy < 2.2;
  el.animate(
    [
      { transformOrigin: '0 0', transform: `translate(${was.x - now.x}px, ${was.y - now.y}px)${scale ? ` scale(${sx}, ${sy})` : ''}` },
      { transformOrigin: '0 0', transform: 'none' },
    ],
    { duration: 160, easing: 'cubic-bezier(.2,.75,.23,1)' },
  );
}
