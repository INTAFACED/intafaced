/** TRIAL ONLY. What the box is showing right now. Outside React, so a key press is answered in the same turn. */
import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { navigate } from '../../app/location';
import { actionById, actionsFor, exists, keyOf, nameOf, openOf, thingId, thingOf, togglePageKeys, type FormSpec, type Thing } from './actions';
import { areaOf, type Result } from './search';
import { getMine, setMine, suggestWord, used, pinOf } from './mine';
import { getWorld, readPrices } from './store';
import { needsAmount } from './plan';

export type View =
  | { v: 'list' }
  | { v: 'form'; spec: FormSpec }
  | { v: 'review'; spec: FormSpec };
/** `set`: giving one action a short word or a page key, inside the menu itself. */
export type Menu = { thing: Thing; typed: string; at: number; set?: 'word' | 'key'; action?: string };
export type PageMenu = { thing: Thing; x: number; y: number; at: number };
export type Toast = { id: number; title: string; sub?: string; word?: { action: string; thing: string; word: string } };
export type Ui = {
  open: boolean;
  stack: View[];
  query: string;
  /** The highlighted result. Null: the usual first one. */
  at: number | null;
  menu: Menu | null;
  page: PageMenu | null;
  toasts: Toast[];
  /** The list was asked for before anything was typed. */
  grown: boolean;
  /** ⌘ is held down: the widgets show their numbers. */
  mod: boolean;
  /** A form left unconfirmed, offered again on reopening. */
  left: FormSpec | null;
  /** The thing on the page, or chosen on it, when the box opened. */
  context: Thing | null;
  /** ⌘K came a second time before the coins were loaded. The menu opens as soon as they are. */
  wantMenu: boolean;
};
let ui: Ui = { open: false, stack: [{ v: 'list' }], query: '', at: null, menu: null, page: null, toasts: [], grown: false, mod: false, left: null, context: null, wantMenu: false };
const listeners = new Set<() => void>();
export const getUi = () => ui;
export const useUi = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    getUi,
  );
export const setUi = (next: Partial<Ui>) => {
  ui = { ...ui, ...next };
  for (const listener of listeners) listener();
};
export const top = () => ui.stack.at(-1)!;

const drafts = new Map<string, { amount: string; unit?: 'usdc' | 'coin' }>();
const draftKey = (s: FormSpec) => (s.form === 'trade' ? `trade:${s.side}:${s.coin}` : s.form === 'move' ? `move:${s.from}` : s.form === 'alert' ? `alert:${s.coin}` : '');
const withDraft = (s: FormSpec): FormSpec => {
  const kept = drafts.get(draftKey(s));
  return kept && needsAmount(s) && !('amount' in s && s.amount) ? ({ ...s, amount: kept.amount, ...(s.form === 'trade' ? { unit: kept.unit } : {}) } as FormSpec) : s;
};

/* ---- the thing on the page ---- */
export function thingAt(el: Element | null): Thing | null {
  const id = el?.closest<HTMLElement>('[data-thing]')?.dataset.thing ?? el?.closest('tr')?.querySelector<HTMLElement>('[data-thing-row]')?.dataset.thingRow;
  const t = id ? thingOf(id) : null;
  return t && exists(t) ? t : null;
}
export function thingOnPage(): Thing | null {
  const chosen = thingAt(document.activeElement);
  if (chosen) return chosen;
  const coin = /^\/coin\/([A-Za-z0-9]+)/.exec(location.pathname)?.[1]?.toUpperCase();
  const symbol = location.pathname.startsWith('/trade/futures') ? new URLSearchParams(location.search).get('symbol') : null;
  const t: Thing | null = coin ? { kind: 'coin', coin } : symbol ? { kind: 'coin', coin: symbol.split('-')[0]! } : null;
  return t && exists(t) ? t : null;
}

/* ---- open and close ---- */
let returnTo: HTMLElement | null = null;
const remember = () => {
  if (!ui.open && !ui.page) returnTo = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
};
/** Drawn and focused before the key press ends, so the next letter lands in the box. */
export function openBox(query = '', view?: View) {
  remember();
  const context = ui.open ? ui.context : thingOnPage();
  if (performance.now() - getWorld().readAt > 8_000) void readPrices();
  flushSync(() => setUi({ open: true, stack: [view ?? { v: 'list' }], query, at: null, menu: null, page: null, grown: false, mod: false, context }));
}
export function closeBox(restore = true) {
  const now = top();
  const left = (now.v === 'form' || now.v === 'review') && needsAmount(now.spec) && 'amount' in now.spec && now.spec.amount ? now.spec : ui.left;
  flushSync(() => setUi({ open: false, stack: [{ v: 'list' }], query: '', at: null, menu: null, page: null, grown: false, mod: false, wantMenu: false, left }));
  if (restore && returnTo?.isConnected) returnTo.focus({ preventScroll: true });
}
export function back() {
  if (ui.menu?.action) return setUi({ menu: { ...ui.menu, action: undefined, typed: '', at: 0 } });
  if (ui.menu?.set) return setUi({ menu: { thing: ui.menu.thing, typed: '', at: 0 } });
  if (ui.menu) return setUi({ menu: null });
  if (ui.stack.length > 1) return setUi({ stack: ui.stack.slice(0, -1) });
  if (ui.stack[0]!.v === 'list' && ui.query) return setUi({ query: '', at: null, grown: false });
  if (ui.stack[0]!.v === 'list' && ui.grown) return setUi({ grown: false, at: null });
  closeBox();
}
export const push = (view: View) => setUi({ stack: [...ui.stack, view], menu: null });
/** A close or a cancel has nothing to type, so it opens on its review. */
export function openForm(spec: FormSpec, review = false) {
  const full = withDraft(spec);
  const view: View = { v: !needsAmount(full) || review ? 'review' : 'form', spec: full };
  if (ui.open) push(view);
  else openBox('', view);
}
export function editForm(spec: FormSpec) {
  if ('amount' in spec) drafts.set(draftKey(spec), { amount: spec.amount ?? '', unit: spec.form === 'trade' ? spec.unit : undefined });
  setUi({ stack: [...ui.stack.slice(0, -1), { v: 'form', spec }] });
}
export function finished(spec: FormSpec) {
  drafts.delete(draftKey(spec));
  ui = { ...ui, left: null, stack: [{ v: 'list' }] };
  closeBox();
}

/* ---- small messages ---- */
let toastId = 0;
export function say(title: string, sub?: string, word?: Toast['word']) {
  const id = (toastId += 1);
  setUi({ toasts: [...ui.toasts.slice(-1), { id, title, sub, word }] });
  setTimeout(() => dropToast(id), word ? 20_000 : 6_000);
}
export const dropToast = (id: number) => setUi({ toasts: ui.toasts.filter((x) => x.id !== id) });

/** Counts what was really done. The third time, one quiet suggestion, and never again for that action. */
export function didIt(action: string, thing: string) {
  const id = `${action}|${thing}`;
  const mine = getMine();
  const times = (mine.done[id] ?? 0) + 1;
  setMine({ done: { ...mine.done, [id]: times } });
  const t = thingOf(thing);
  const a = actionById(action);
  if (times < 3 || !t || !a || mine.offered.includes(id) || mine.words.some((w) => w.action === action && w.thing === thing)) return;
  setMine({ offered: [...mine.offered, id] });
  const name = nameOf(t).replace(/^Your/, 'your');
  const plain = a.name(t);
  const what = action === 'buy' || action === 'sell' ? `${plain} ${name}` : / it\b/.test(plain) ? plain.replace(/ it\b/, ` ${name}`) : action === 'alert' ? `${plain} for ${name}` : action === 'move' || plain.includes(name) ? plain : `${plain}: ${name}`;
  say(`You do this often: ${what.charAt(0).toLowerCase()}${what.slice(1)}`, 'Next time, just type a short word for it.', { action, thing, word: suggestWord(what, getWorld().coins) });
}

/* ---- doing something ---- */
export function doAction(action: string, t: Thing) {
  const a = actionById(action);
  if (!a) return;
  if (a.form) return openForm(a.form(t));
  didIt(action, thingId(t));
  if (a.go) {
    const href = a.go(t);
    closeBox(false);
    navigate(href);
    return;
  }
  const said = a.run(t);
  closeBox();
  if (said && !(action === 'pin' && location.pathname === '/home')) say(said);
  if (action.startsWith('pin') && pinOf(thingId(t)))
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`.bx-pin[data-thing="${CSS.escape(thingId(t))}"]`)?.focus());
}
export function pick(r: Result) {
  if (r.off) return;
  if (r.kind !== 'type') {
    used(r.kind === 'thing' ? thingId(r.thing) : r.id);
    if (r.id.startsWith('g:')) used(`${areaOf(location.pathname)}/${r.id}`);
  }
  if (r.kind === 'type') return setUi({ query: r.text, at: null });
  if (r.kind === 'keys') return togglePageKeys();
  if (r.kind === 'form') return openForm(r.spec);
  if (r.kind === 'act') return doAction(r.action, r.thing);
  closeBox(false);
  navigate(r.kind === 'go' ? r.href : openOf(r.thing));
}
export function openMenu(t: Thing, action?: string) {
  const all = actionsFor(t);
  if (all.length) setUi({ menu: { thing: t, typed: '', at: Math.max(0, all.findIndex((a) => a.id === action)) } });
}
export function openPageMenu(t: Thing, x: number, y: number) {
  remember();
  flushSync(() => setUi({ page: { thing: t, x, y, at: 0 } }));
}
export function closePageMenu() {
  flushSync(() => setUi({ page: null }));
  if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
}

const askMenu = () => (getWorld().ready ? document.dispatchEvent(new Event('bx:menu')) : setUi({ wantMenu: !ui.wantMenu }));

/* ---- keys, listened to from the first moment the app's code runs ---- */
const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || Boolean(el.closest('input, textarea, select, [role="textbox"], [role="combobox"], [role="slider"]')));
const otherDialog = () => [...document.querySelectorAll('dialog[open], [aria-modal="true"]')].some((el) => !el.closest('.bx'));

let mounted = false;
// Before this file has loaded, a few lines in the page's head (proto/demo.vite.config.ts) keep the keys; here they are taken over.
const head = (window as { __keptKeys?: { typed: string | null; menu: boolean; stop: () => void } }).__keptKeys;
let early: string | null = head?.typed ?? null;
let earlyMenu = head?.menu ?? false;
head?.stop();
/** Letters typed after ⌘K but before the app is drawn are kept and put in the box. */
export const boxMounted = () => {
  // Opening waits for the drawing to end; until then letters still go to `early`, so none falls in between.
  const ready = setTimeout(() => {
    mounted = true;
    const typed = early;
    early = null;
    if (typed !== null) openBox(typed);
    if (earlyMenu && !typed) askMenu();
    earlyMenu = false;
  });
  return () => {
    clearTimeout(ready);
    mounted = false;
  };
};

window.addEventListener(
  'keydown',
  (e) => {
    const chord = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    const stop = () => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    if (!mounted) {
      if (chord) {
        if (early === '' && !e.repeat) earlyMenu = !earlyMenu;
        early ??= '';
        stop();
      } else if (early !== null && plain && e.key.length === 1) {
        early += e.key;
        stop();
      }
      return;
    }
    if (ui.open) {
      // Focus can be lost to the page (a re-render, a click). The box takes it back before the letter lands.
      if (!document.activeElement?.closest('.bx')) (document.querySelector<HTMLElement>('.bx-act [data-main]') ?? document.querySelector<HTMLElement>('.bx [data-main]'))?.focus();
      if (chord) {
        stop();
        if (!e.repeat) askMenu();
      } else if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && /^[1-4]$/.test(e.key)) {
        // Only while the widgets are showing. Otherwise the browser keeps its own ⌘1.
        if (document.querySelector(`.bx-gl > :nth-child(${e.key})`) && !ui.menu) {
          stop();
          if (!e.repeat) document.querySelector<HTMLElement>(`.bx-gl > :nth-child(${e.key})`)!.click();
        }
      }
      const held = e.key === 'Meta' || e.key === 'Control';
      if (ui.open && ui.mod !== held && (held || !e.metaKey)) setUi({ mod: held });
      return;
    }
    if (location.pathname.startsWith('/pay/')) return;
    if (chord || (e.key === '/' && plain && !typing(e.target))) {
      if (otherDialog()) return;
      stop();
      if (!e.repeat) openBox();
      return;
    }
    if (ui.page || !plain || e.repeat || e.defaultPrevented || e.key.length !== 1) return;
    // The desk has its own letters. Elsewhere a letter acts on the chosen row, or on the coin this page is about.
    if (getMine().keysOff || typing(e.target) || otherDialog() || location.pathname.startsWith('/trade/')) return;
    const t = thingOnPage();
    const action = t && actionsFor(t).find((a) => keyOf(a) === e.key.toUpperCase());
    if (!t || !action) return;
    stop();
    remember();
    doAction(action.id, t);
  },
  true,
);
const letGo = (e: Event) => {
  if (ui.mod && (!('key' in e) || e.key === 'Meta' || e.key === 'Control')) setUi({ mod: false });
};
window.addEventListener('keyup', letGo, true);
window.addEventListener('blur', letGo);
window.addEventListener('contextmenu', (e) => {
  const t = e.target instanceof Element && !e.target.closest('.bx, input, textarea') ? thingAt(e.target) : null;
  if (!t) return;
  e.preventDefault();
  const box = (e.target as Element).closest('[data-thing], tr')!.getBoundingClientRect();
  openPageMenu(t, e.clientX || box.left + 40, e.clientY || box.bottom);
});
window.addEventListener('popstate', () => {
  if (ui.page) setUi({ page: null });
});
