import { dialogOpen } from '../trading-keys';
import { cycle, jump, type PerpLayouts } from '../layouts';

/**
 * The layout keys (S08): Option or Alt with ← and → for the previous and next layout, 1 to 8 to jump to one, N for a
 * new one. Not while the person is typing in a field, nor while a dialog is open over the desk: an order review open
 * would otherwise lose its place as the layout moved the order panel under it, and with it its modality.
 */
export function layoutKey(e: KeyboardEvent, move: (update: (held: PerpLayouts) => PerpLayouts) => void, openAdding: () => void) {
  if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || typing(e.target) || dialogOpen(e.target, document)) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault();
    move((held) => cycle(held, e.key === 'ArrowRight' ? 1 : -1));
    return;
  }
  const digit = /^Digit([1-8])$/.exec(e.code);
  if (digit) {
    e.preventDefault();
    move((held) => jump(held, Number(digit[1])));
    return;
  }
  if (e.code === 'KeyN') {
    e.preventDefault();
    openAdding();
  }
}

/**
 * The new-layout choices opened by Alt+N: the element focus was on when they opened (to take it back to when they close),
 * whether the first choice is still to take the focus, and that first choice once drawn.
 */
export type Keyed = { back: HTMLElement | null; focusFirst: boolean; first: HTMLButtonElement | null };

/**
 * The widget keys (S08): Shift with an arrow moves the focus to the next panel on the desk (↓ or →) or the one before
 * (↑ or ←), in reading order, round from the last to the first. It only moves the focus and presses nothing; not with
 * Alt, Ctrl or ⌘ held, nor while the person is typing in a field.
 *
 * The focus lands on the panel itself (its labelled section), never on a control inside it: a panel whose first control
 * was a text field (the chart's market search) kept every later press, since a key in a field is the field's, and one
 * whose first control was a menu key (the account panel's ⋮) opened its menu on the next press (issue 13363). Tab goes on
 * from the panel into its controls. The order is each panel's place with its column unscrolled, since moving to the panel
 * below a column's window scrolls that column.
 */
export function panelKey(e: KeyboardEvent, room: HTMLElement | null) {
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (!step || !e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || typing(e.target) || !room) return;
  const panels = [...room.querySelectorAll<HTMLElement>('[data-panel]')]
    .map((el) => ({
      el,
      at: el.getBoundingClientRect(),
      unscrolledTop: el.getBoundingClientRect().top + (el.closest('.pd-column')?.scrollTop ?? 0),
    }))
    .sort((a, b) => a.unscrolledTop - b.unscrolledTop || a.at.left - b.at.left)
    .map(({ el }) => el);
  if (panels.length === 0) return;
  e.preventDefault();
  const now = panels.findIndex((el) => el.contains(document.activeElement));
  const slot = panels[now === -1 ? (step > 0 ? 0 : panels.length - 1) : (now + step + panels.length) % panels.length]!;
  const next = slot.querySelector<HTMLElement>('section[aria-label]') ?? slot;
  next.tabIndex = -1;
  next.focus();
}

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
