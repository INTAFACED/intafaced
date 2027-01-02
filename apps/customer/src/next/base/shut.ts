import { useLayoutEffect } from 'react';

/**
 * What lies behind a window or a sheet is shut: no finger, no key and no screen reader gets into it.
 *
 * The browser's own way, `inert` and `showModal()`, is a style that every element under it inherits. Each window that came or went styled
 * the whole page behind it anew before it could show itself: a third to a half of what opening Search or closing a trade took. So the page
 * says it once, on its outermost element (`data-shut`, with `aria-hidden` beside it), and this keeps everybody out of it.
 */
const SHUT = '[inert],[data-shut]';
const isShut = (el: Element): boolean => !!el.closest(SHUT);

/** The windows that stand over the page without `showModal()`, the topmost last. */
const layers: HTMLElement[] = [];
/** A window the browser itself put over everything keeps its own keys. */
const nativeOver = (): Element | null => document.querySelector('dialog:modal');
const isBehind = (el: Element): boolean => {
  if (el.closest('[data-shut]')) return true;
  const top = layers.at(-1);
  return !!top && !top.contains(el) && !el.closest('dialog:modal');
};

const STOPS = 'a[href],button,input,select,textarea,summary,[tabindex],[contenteditable]';
const stopsOf = (layer: Element): HTMLElement[] =>
  [...layer.querySelectorAll<HTMLElement>(STOPS)].filter(
    (one) => one.tabIndex >= 0 && !one.matches(':disabled') && !isShut(one) && one.checkVisibility({ visibilityProperty: true }),
  );
/** Which way the last Tab went, while the browser is still moving the focus for it. */
let tabbed: 'on' | 'back' | null = null;

/** Somebody came behind it after all, by a key or by code. They are put back where they were, and what they touched never hears of it. */
function onFocus(e: FocusEvent): void {
  const at = e.target;
  if (!(at instanceof HTMLElement) || !isBehind(at)) return;
  e.stopImmediatePropagation();
  if (e.type !== 'focus') return;
  const from = e.relatedTarget instanceof HTMLElement && !isBehind(e.relatedTarget) ? e.relatedTarget : null,
    layer = layers.at(-1) ?? from?.closest('[role=dialog],dialog'),
    to = tabbed && layer ? stopsOf(layer).at(tabbed === 'on' ? 0 : -1) : from;
  at.blur();
  (to ?? from)?.focus({ preventScroll: true });
}
/** A press there does nothing, as long as what will lie over it isn't drawn yet. What began before may still end. */
function onPress(e: Event): void {
  if (!e.isTrusted || !(e.target instanceof Element) || !e.target.closest('[data-shut]')) return;
  if (e.cancelable) e.preventDefault();
  e.stopImmediatePropagation();
}
function onTabDown(e: KeyboardEvent): void {
  tabbed = e.key === 'Tab' ? (e.shiftKey ? 'back' : 'on') : null;
}
const onKeyUp = (): void => void (tabbed = null);
/** Tab goes round in the topmost window. */
function onTab(e: KeyboardEvent): void {
  const top = layers.at(-1);
  if (!top || e.key !== 'Tab' || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || nativeOver()) return;
  const all = stopsOf(top),
    at = document.activeElement,
    end = all.at(e.shiftKey ? 0 : -1);
  if (at && at !== end && top.contains(at)) return;
  e.preventDefault();
  all.at(e.shiftKey ? -1 : 0)?.focus();
}

const PRESSES = ['pointerdown', 'mousedown', 'touchstart', 'click', 'dblclick', 'contextmenu'] as const;
let held = 0;
function guard(): () => void {
  if (!held++) {
    for (const type of ['focus', 'focusin'] as const) addEventListener(type, onFocus, true);
    for (const type of PRESSES) addEventListener(type, onPress, { capture: true, passive: type === 'touchstart' });
    addEventListener('keydown', onTabDown, true);
    addEventListener('keyup', onKeyUp, true);
    addEventListener('keydown', onTab);
  }
  let on = true;
  return () => {
    if (!on) return;
    on = false;
    if (--held) return;
    tabbed = null;
    for (const type of ['focus', 'focusin'] as const) removeEventListener(type, onFocus, true);
    for (const type of PRESSES) removeEventListener(type, onPress, true);
    removeEventListener('keydown', onTabDown, true);
    removeEventListener('keyup', onKeyUp, true);
    removeEventListener('keydown', onTab);
  };
}

/** Beside `data-shut` and `aria-hidden` on the page itself. Whoever stood in it stands nowhere, until the window takes them. */
export function useShutBehind(on: boolean): void {
  useLayoutEffect(() => {
    if (!on) return;
    const at = document.activeElement;
    if (at instanceof HTMLElement && at.closest('[data-shut]')) at.blur();
    return guard();
  }, [on]);
}

/** Whether this browser can lay a window over everything and still close it with Escape or its back button, without `showModal()`. */
export const LAYS =
  typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype && 'showPopover' in HTMLElement.prototype;
/**
 * Lays a window over everything, and `cover` under it, which takes every press beside it. Returns what puts it away. A box on a second screen has a page of
 * its own, which nobody guards here: its window shuts that page the browser's way, and the desk goes on.
 */
export function layOver(dialog: HTMLDialogElement, cover: HTMLElement | null): () => void {
  if (!LAYS || !cover || dialog.ownerDocument !== document) {
    dialog.showModal();
    return () => dialog.close();
  }
  const away = (): void => {
    for (const one of [dialog, cover]) if (one.matches(':popover-open')) one.hidePopover();
  };
  // Closed by the browser itself it still lies there as a popover, and as one it can't be opened again.
  away();
  const free = guard();
  // Before it opens: opening it puts the focus into it.
  layers.push(dialog);
  dialog.show();
  cover.showPopover();
  dialog.showPopover();
  return () => {
    layers.splice(layers.lastIndexOf(dialog), 1);
    free();
    away();
    dialog.close();
  };
}
