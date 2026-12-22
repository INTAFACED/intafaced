import { useCallback, useRef, useState } from 'react';
import { useEventListener, useTimeout } from '../../../../shared/outside';
import { usePreferences } from '../../../../shared/preferences';
import { boundKey, isDeskKeyAction, keyParts, useBoundKeys } from './desk-keys';
import { MODIFIERS } from './modifier-keys';
import './overlays.css';

const REST_MS = 450;
const NEXT_MS = 60;
const STILL_WARM_MS = 400;
const GAP_PX = 6;
const EDGE_PX = 8;
const WIDE_PX = 320;
const TALL_PX = 120;

type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom' | 'width' | 'height'>;
type Size = { width: number; height: number };
type Point = { x: number; y: number };

export function tipPlace(control: Box, tip: Size, room: Size, pointer: Point | null, beside = false): Point {
  const within = (at: number, size: number, whole: number) => Math.max(EDGE_PX, Math.min(at, whole - size - EDGE_PX));
  if (beside) {
    const y = within(control.top + (control.height - tip.height) / 2, tip.height, room.height);
    if (control.right + GAP_PX + tip.width + EDGE_PX <= room.width) return { x: control.right + GAP_PX, y };
    if (control.left - GAP_PX - tip.width >= EDGE_PX) return { x: control.left - GAP_PX - tip.width, y };
  }
  const middle = pointer && control.width > WIDE_PX ? pointer.x : control.left + control.width / 2;
  const byPointer = pointer !== null && control.height > TALL_PX;
  const under = (byPointer ? pointer.y + 2 * EDGE_PX : control.bottom) + GAP_PX;
  const over = (byPointer ? pointer.y : control.top) - GAP_PX - tip.height;
  const y = under + tip.height + EDGE_PX <= room.height || over < EDGE_PX ? under : over;
  return { x: within(middle - tip.width / 2, tip.width, room.width), y: within(y, tip.height, room.height) };
}

const TIPPED = '[title], [data-desk-key], [data-tip-keys], [data-tip-held]';
const isNamedWithoutTitle = (el: Element) =>
  el.hasAttribute('aria-label') ||
  el.hasAttribute('aria-labelledby') ||
  (el.textContent ?? '').trim() !== '' ||
  el.closest('label') !== null;

function readsWhole(el: Element, words: string): boolean {
  if ((el.textContent ?? '').trim() !== words) return false;
  return [el, ...el.querySelectorAll('*')].every((one) => one.scrollWidth <= one.clientWidth + 1 || one.clientWidth === 0);
}

export function heldTitles() {
  const held = new Map<Element, { title: string; named: boolean }>();
  const take = (el: Element) => {
    const title = el.getAttribute('title');
    if (!title) return;
    const named = held.get(el)?.named ?? !isNamedWithoutTitle(el);
    if (named) el.setAttribute('aria-label', title);
    held.set(el, { title, named });
    el.setAttribute('data-tip-held', '');
    el.setAttribute('title', '');
  };
  const give = (el: Element) => {
    const one = held.get(el);
    if (!one) return;
    held.delete(el);
    el.removeAttribute('data-tip-held');
    if (one.named) el.removeAttribute('aria-label');
    if (el.getAttribute('title') === '') el.setAttribute('title', one.title);
  };
  return {
    keepOnly(path: readonly Element[]) {
      for (const el of Array.from(held.keys())) if (!path.includes(el)) give(el);
      for (const el of path) take(el);
    },
    changed(el: Element) {
      if (!el.hasAttribute('title')) give(el);
      else take(el);
    },
    titleOf: (el: Element) => held.get(el)?.title ?? el.getAttribute('title') ?? '',
  };
}

interface Tip {
  control: Element;
  words: string;
  keys: readonly string[];
  pointer: Point | null;
}

const page = typeof document === 'undefined' ? null : document;

export function DeskTips() {
  const { deskKeys } = usePreferences();
  const bound = useBoundKeys();
  const own = useRef<HTMLSpanElement | null>(null);
  const titles = useRef(heldTitles());
  const pointer = useRef<Point | null>(null);
  const lastShown = useRef(-Infinity);
  const watching = useRef<MutationObserver | null>(null);
  const [asked, setAsked] = useState<{ control: Element; byPointer: boolean; rest: number } | null>(null);
  const [tip, setTip] = useState<Tip | null>(null);

  const wordsOf = useCallback(
    (control: Element): Pick<Tip, 'words' | 'keys'> | null => {
      const title = titles.current.titleOf(control);
      const { deskKey, tipKeys } = control instanceof HTMLElement ? control.dataset : {};
      const key = isDeskKeyAction(deskKey) ? boundKey(bound, deskKey) : null;
      const keys = !deskKeys ? [] : key ? keyParts(key, MODIFIERS.alt) : (tipKeys?.split(' ') ?? []);
      if (control.getAttribute('aria-expanded') === 'true') return null;
      const words = title || (keys.length > 0 ? (control.getAttribute('aria-label') ?? (control.textContent ?? '').trim()) : '');
      if (words === '' || (keys.length === 0 && readsWhole(control, words))) return null;
      return { words, keys };
    },
    [bound, deskKeys],
  );
  const keepCurrent = (control: Element) => {
    titles.current.changed(control);
    const words = wordsOf(control);
    setTip((now) => {
      if (!now || now.control !== control || !words) return null;
      return words.words === now.words && words.keys.join() === now.keys.join() ? now : { ...now, ...words };
    });
  };
  const hide = (e: Event) => {
    watching.current?.disconnect();
    if (tip) lastShown.current = e.timeStamp;
    setAsked(null);
    setTip(null);
  };
  const ask = (control: Element | null, byPointer: boolean, e: Event) => {
    if (control === (tip?.control ?? asked?.control ?? null)) return;
    hide(e);
    if (!control) return;
    setAsked({ control, byPointer, rest: e.timeStamp - lastShown.current < STILL_WARM_MS ? NEXT_MS : REST_MS });
    watching.current = new MutationObserver(() => keepCurrent(control));
    watching.current.observe(control, { attributes: true, attributeFilter: ['title', 'aria-expanded'] });
  };
  const inDesk = (target: EventTarget | null): Element | null => {
    const desk = own.current?.closest('.pd');
    return desk && target instanceof Element && desk.contains(target) ? target : null;
  };

  useEventListener<PointerEvent>(page, 'pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const target = inDesk(e.target);
    const path: Element[] = [];
    for (let el = target?.closest(TIPPED); el && inDesk(el); el = el.parentElement?.closest(TIPPED)) path.push(el);
    titles.current.keepOnly(path);
    pointer.current = { x: e.clientX, y: e.clientY };
    ask(path[0] ?? null, true, e);
  });
  useEventListener<PointerEvent>(page, 'pointermove', (e) => {
    if (asked) pointer.current = { x: e.clientX, y: e.clientY };
  });
  useEventListener<FocusEvent>(page, 'focusin', (e) => {
    const target = inDesk(e.target)?.closest(TIPPED) ?? null;
    if (target && target === e.target && target.matches(':focus-visible') && !target.matches('input, textarea, select'))
      ask(target, false, e);
    else if (!asked?.byPointer) hide(e);
  });
  useEventListener(page, 'pointerdown', hide, true);
  useEventListener(page, 'keydown', hide, true);
  useEventListener(page, 'scroll', hide, { capture: true, passive: true });
  useEventListener(typeof window === 'undefined' ? null : window, 'blur', hide);

  useTimeout(
    () => {
      if (!asked?.control.isConnected) return setAsked(null);
      const words = wordsOf(asked.control);
      if (words) setTip({ control: asked.control, ...words, pointer: asked.byPointer ? pointer.current : null });
    },
    asked && !tip ? asked.rest : null,
    asked,
  );

  const place = useCallback(
    (el: HTMLSpanElement | null) => {
      if (!el || !tip) return;
      if (typeof el.showPopover === 'function' && el.isConnected && !el.matches(':popover-open')) el.showPopover();
      const size = el.getBoundingClientRect();
      const room = { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight };
      const beside = tip.control.closest('[role="menu"], [role="listbox"]') !== null;
      const at = tipPlace(tip.control.getBoundingClientRect(), size, room, tip.pointer, beside);
      el.style.left = `${Math.round(at.x)}px`;
      el.style.top = `${Math.round(at.y)}px`;
    },
    [tip],
  );

  return (
    <span ref={own} className="lo-tips" aria-hidden="true">
      {tip ? (
        <span key={tip.words} ref={place} className="lo-tip" popover="manual" data-testid="desk-tip">
          <span className="lo-tip-words">{tip.words}</span>
          {tip.keys.length > 0 ? (
            <span className="lo-tip-keys">
              {tip.keys.map((one) => (
                <kbd key={one} className="lo-key">
                  {one}
                </kbd>
              ))}
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
