import { useEffect, type RefObject } from 'react';
import { composing, isApple } from '../../../base/keys';
import { withWindows } from './store';
import type { useBench } from './Boxes';
import { partOf } from './Boxes';
import type { Side } from './layout';

/** Opens the desks with the cursor in the name of the one that stands here. */
export function saveAs(document: Document, name?: string) {
  const win = document.defaultView ?? window;
  document.querySelector<HTMLElement>('[data-desks]')?.click();
  let tries = 0;
  const focus = () => {
    const input = document.querySelector<HTMLInputElement>('.saveAs input');
    if (input) {
      input.focus();
      // Through the field's own setter, so that it is typed text to React as well.
      if (name) {
        Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value')?.set?.call(input, name);
        input.dispatchEvent(new win.Event('input', { bubbles: true }));
      }
    } else if (++tries < 8) win.requestAnimationFrame(focus);
  };
  win.requestAnimationFrame(focus);
}
const controls = 'canvas[tabindex],[role=tab][aria-selected=true],input,button';
/** Search can open a panel before its controls arrive. Give the keyboard to the same box as the ring. */
function focusBox(box: HTMLElement) {
  const first = box.querySelector<HTMLElement>(controls);
  if (first || !box.querySelector('.later')) {
    (first ?? box).focus({ preventScroll: true });
    return;
  }
  box.tabIndex = -1;
  box.focus({ preventScroll: true });
  const doc = box.ownerDocument;
  if (doc.activeElement !== box) {
    box.removeAttribute('tabindex');
    return;
  }
  // A click or another command while it loads ends this handoff.
  const ready = new MutationObserver(() => {
    if (doc.activeElement !== box || !box.hasAttribute('data-here')) return;
    const to = box.querySelector<HTMLElement>('.scanFace') ?? box.querySelector<HTMLElement>(controls);
    to?.focus({ preventScroll: true });
  });
  box.addEventListener(
    'blur',
    () => {
      ready.disconnect();
      box.removeAttribute('tabindex');
    },
    { once: true },
  );
  ready.observe(box, { childList: true, subtree: true });
}
const SIDES: Record<string, Side> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'above', ArrowDown: 'below' };
/** The box the keys mean: the one with the cursor in it, else the one touched last. */
export function useKeys(bench: ReturnType<typeof useBench>, ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const { store, hand } = bench,
      root = ref.current!,
      document = root.ownerDocument,
      window = document.defaultView!;
    let here: string | null = null;
    const touch = (id: string | null, ring = false) => {
      for (const el of hand.slots.values()) el.removeAttribute('data-here');
      here = id;
      if (id && ring) hand.slots.get(id)?.setAttribute('data-here', '');
    };
    const now = () => {
      const n = store.read(),
        inside = document.activeElement?.closest<HTMLElement>('[data-box]')?.dataset.box;
      const id =
        here && n.desk.boxes[here]
          ? here
          : (inside ?? Object.keys(n.desk.boxes).find((k) => n.desk.boxes[k]!.kind === 'chart') ?? Object.keys(n.desk.boxes)[0]!);
      return n.full ?? id;
    };
    const down = (e: PointerEvent) => touch((e.target as Element).closest<HTMLElement>('[data-box]')?.dataset.box ?? null);
    // Tab can leave the panel Search selected without a pointer press. Move its ring and layout keys together.
    const focused = (e: FocusEvent) => {
      const id = (e.target as Element).closest<HTMLElement>('[data-box]')?.dataset.box;
      if (id && id !== here && here && hand.slots.get(here)?.hasAttribute('data-here')) touch(id, true);
    };
    const go = (id: string | null, ring = true) => {
      if (id) {
        touch(id, ring);
        if (!ring) return;
        const el = hand.slots.get(id);
        if (el) focusBox(el);
      }
    };
    hand.go = (id, ring) => window.requestAnimationFrame(() => go(id, ring));
    // Let a drawing use Undo first. Only an unclaimed key reaches the layout on the way back up.
    const historyKey = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && !e.altKey && e.code === 'KeyZ';
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        composing(e) ||
        globalThis.document.querySelector('.summit dialog[open], .summit .workArea[data-shut]') ||
        document.querySelector('.summit dialog[open]')
      )
        return;
      const alt = e.altKey && !e.metaKey && !e.ctrlKey && !e.getModifierState('AltGraph');
      // Search gives the cursor back to Size, and "Undo Alt Z" then stands beside it. A number has no use for the key; words may (Option Z is a letter).
      const undoes = alt && e.code === 'KeyZ' && e.target instanceof window.Element && e.target.matches('[inputmode=decimal]');
      if (
        !undoes &&
        e.target instanceof window.Element &&
        e.target.closest('input:not([type=checkbox]),textarea,select,[contenteditable]:not([contenteditable=false])')
      ) {
        // Back and Forward would discard the edit. On a Mac these arrows move by word instead.
        if (alt && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !isApple()) e.preventDefault();
        return;
      }
      if (historyKey(e)) {
        e.preventDefault();
        if (e.shiftKey) store.redo();
        else store.undo();
        return;
      }
      if (e.key === 'Escape' && store.read().full && !document.querySelector('.summit :popover-open, .summit [data-unit-menu]')) {
        e.preventDefault();
        store.fill(null);
        return;
      }
      if (!alt) return;
      const id = now(),
        name = partOf(store.read().desk.boxes[id]?.kind ?? '')?.name ?? 'Box',
        side = SIDES[e.key];
      const run = (): unknown => {
        if (side) return e.shiftKey ? (store.carry(id, side), touch(id, true)) : go(store.step(id, side));
        if (e.code === 'BracketLeft' || e.code === 'BracketRight')
          return store.stretch(id, e.shiftKey ? 'h' : 'w', e.code === 'BracketRight' ? 24 : -24);
        if (e.shiftKey && e.code !== 'KeyZ') return false;
        if (e.key === 'Enter') return store.fill(id);
        const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
        if (digit) {
          const to = store.read().desks.all[Number(digit) - 1];
          return to ? store.open(to.id) : false;
        }
        switch (e.code) {
          case 'KeyZ':
            return e.shiftKey ? store.redo() : store.undo();
          case 'KeyG':
            return go(store.tab(id));
          case 'KeyD':
            return go(store.add(store.read().desk.boxes[id]!.kind, { ...store.read().desk.boxes[id]! }, undefined, id));
          case 'KeyW':
            return store.close([id], name);
          case 'KeyO':
            return withWindows(store, (it) => it.away(bench, id, name));
          case 'KeyB':
            return document.querySelector<HTMLElement>('[data-back]')?.click();
          case 'KeyM':
            return hand.slots.get(id)?.querySelector<HTMLElement>('[data-menu]')?.click();
          case 'KeyS':
            return saveAs(document);
          case 'KeyN':
            return document.querySelector<HTMLElement>('[data-add]')?.click();
        }
        return false;
      };
      if (run() !== false) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    root.addEventListener('pointerdown', down, true);
    root.addEventListener('focusin', focused, true);
    const before = (e: KeyboardEvent) => {
      if (!historyKey(e)) key(e);
    };
    const after = (e: KeyboardEvent) => {
      if (historyKey(e)) key(e);
    };
    window.addEventListener('keydown', before, true);
    window.addEventListener('keydown', after);
    return () => {
      root.removeEventListener('pointerdown', down, true);
      root.removeEventListener('focusin', focused, true);
      window.removeEventListener('keydown', before, true);
      window.removeEventListener('keydown', after);
    };
  }, [bench, ref]);
}
