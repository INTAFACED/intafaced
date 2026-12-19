import { navigate } from '../../app/location';
import { coinOfThing, exists, isStarred, nameOf, thingId, thingOf, type Thing } from './actions';
import { charOf, digitOf, heldOf } from './keyboard';
import { getMine, pin, pinOf, setMine } from './mine';
import { back, closeBox, getUi, runInlineAction, say, setUi } from './ui';

export type Chosen = { thing: Thing | null; text: string | null; cards: readonly Thing[] };
const NOTHING: Chosen = { thing: null, text: null, cards: [] };
let chosen: Chosen = NOTHING;
export const registerChosen = (next: Chosen) => {
  chosen = next;
};

let closeHint: () => boolean = () => false;
export const registerHint = (close: () => boolean) => {
  closeHint = close;
};

let openSettings = () => navigate('/uc/account');
export const registerSettings = (open: () => void) => {
  openSettings = open;
};

const onList = () => getUi().stack.at(-1)!.v === 'list';

export function openCard(place: number): void {
  if (!onList() || getUi().menu) return;
  document.querySelector<HTMLElement>(`.bx-gl > :nth-child(${place})`)?.click();
}

function favourite(): void {
  const { menu } = getUi();
  if (menu?.set) return;
  const thing = menu ? menu.thing : onList() ? chosen.thing : null;
  const coin = thing && coinOfThing(thing);
  if (coin && exists({ kind: 'coin', coin })) runInlineAction('watch', { kind: 'coin', coin });
}

const ORDINAL = ['first', 'second', 'third'];
function moveFavourite(step: 1 | -1): void {
  const { thing, cards } = chosen;
  if (!thing || !onList() || getUi().menu) return;
  if (thing.kind === 'coin' && isStarred(thing.coin)) {
    const shown = cards.flatMap((t) => (t.kind === 'coin' && isStarred(t.coin) ? [t.coin] : []));
    const other = shown[shown.indexOf(thing.coin) + step];
    if (shown.includes(thing.coin) && other) {
      const own = thing.coin;
      setMine({ watched: getMine().watched.map((c) => (c === own ? other : c === other ? own : c)) });
    }
  }
  const id = thingId(thing);
  if (!pinOf(id)) return;
  const { pins } = getMine();
  const there = (i: number) => {
    const t = thingOf(pins[i]!.thing);
    return t !== null && exists(t);
  };
  let to = pins.findIndex((p) => p.thing === id) + step;
  while (pins[to] && !there(to)) to += step;
  if (!pins[to]) return;
  pin.move(id, to);
  say(`${nameOf(thing)} is ${ORDINAL[to] ?? `number ${to + 1}`} on your Home`);
}

const isSearch = (el: EventTarget | null): el is HTMLInputElement =>
  el instanceof HTMLInputElement && el.matches('.bx-portal :is(.bx-in, .bx-act) input[data-main]');

function marked(): boolean {
  const el = document.activeElement;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.selectionStart !== el.selectionEnd;
  return Boolean(window.getSelection()?.toString());
}

function copyRow(): boolean {
  const { thing, text } = chosen;
  if (!onList() || getUi().menu || !isSearch(document.activeElement) || marked() || !text) return false;
  if (thing?.kind === 'coin' || thing?.kind === 'position') return false;
  closeBox();
  const failed = () => say('Nothing was copied', 'Your browser did not allow it.');
  if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => say(`Copied “${text}”`), failed);
  else failed();
  return true;
}

type Before = {
  field: HTMLInputElement;
  value: string;
  from: number | null;
  to: number | null;
  query: string;
  at: number | null;
  grown: boolean;
};
const before = (field: HTMLInputElement): Before => {
  const { query, at, grown } = getUi();
  return { field, value: field.value, from: field.selectionStart, to: field.selectionEnd, query, at, grown };
};
let begun: Before | null = null;
let undo: Before | null = null;

function putBack(was: Before): void {
  if (was.field.value !== was.value) {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    set?.call(was.field, was.value);
  }
  if (was.from !== null) was.field.setSelectionRange(was.from, was.to);
}

let watching = false;
export function watchAccents(): void {
  if (watching) return;
  watching = true;
  const drop = (e: Event) => {
    if (undo?.field !== e.target) return;
    e.stopImmediatePropagation();
    putBack(undo!);
  };
  window.addEventListener(
    'compositionstart',
    (e) => {
      if (!undo && isSearch(e.target)) begun = before(e.target);
    },
    true,
  );
  window.addEventListener('input', drop, true);
  window.addEventListener(
    'compositionend',
    (e) => {
      begun = null;
      drop(e);
    },
    true,
  );
  const over = () => {
    undo = null;
  };
  window.addEventListener('keyup', over, true);
  window.addEventListener('blur', over);
}

function noAccent(): boolean {
  const { menu } = getUi();
  const field = document.activeElement;
  if (!isSearch(field) || menu?.set || !(menu || onList())) return false;
  const was = begun?.field === field ? begun : before(field);
  begun = null;
  putBack(was);
  undo = was;
  if (menu) setUi({ menu: { ...menu, typed: was.value } });
  else if (getUi().query !== was.query) setUi({ query: was.query, at: was.at, grown: was.grown });
  return true;
}

export function shortcut(e: KeyboardEvent): boolean {
  undo = null;
  const held = heldOf(e);
  if (held === 'none' && e.key === 'Escape') return closeHint();
  if (held === 'none' || held === 'other') return false;
  const once = (run: () => void) => {
    if (!e.repeat) run();
    return true;
  };
  const char = charOf(e);
  const { open, menu, stack } = getUi();

  if (!open) return false;

  if (held === 'alt') return e.key === 'Dead' && noAccent();
  if (held === 'mod+shift' || held === 'ctrl+shift') {
    if (char === 'f' || char === 'w') return once(favourite);
    const card = held === 'ctrl+shift' ? digitOf(e) : null;
    return card === null ? false : once(() => openCard(card || 10));
  }
  if (held === 'mod+alt') {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') return once(() => moveFavourite(e.key === 'ArrowUp' ? -1 : 1));
    const card = digitOf(e);
    return card === null ? false : once(() => openCard(card || 10));
  }
  if (char === ',')
    return once(() => {
      closeBox(false);
      openSettings();
    });
  if (char === '[' && (menu || stack.length > 1)) return once(back);
  if (char === 'c' && !e.repeat) return copyRow();
  return false;
}
