import { deskKeysOn, keyActionOf, keysBlocked, typing, type DeskKeys } from '../desk-keys';
import { cycle, jump, type PerpLayouts } from '../layouts';

/**
 * The layout keys (S08), by default Option or Alt with ← and → for the previous and next layout and N for a new one
 * (each a key the person can change, desk-keys.ts), and the fixed Option or Alt with 1 to 8 to jump to one. Through the
 * desk's one check (`keysBlocked`): not while the person is typing in a field, nor while a dialog is open over the desk
 * (an order review open would otherwise lose its place as the layout moved the order panel under it, and with it its
 * modality), nor with the desk's keys switched off.
 */
export function layoutKey(
  e: KeyboardEvent,
  move: (update: (held: PerpLayouts) => PerpLayouts) => void,
  openAdding: () => void,
  keys: DeskKeys | undefined = undefined,
) {
  const digit = /^Digit([1-8])$/.exec(e.code);
  if (digit && e.altKey && !e.shiftKey && !keysBlocked(e, document)) {
    e.preventDefault();
    move((held) => jump(held, Number(digit[1])));
    return;
  }
  const action = keyActionOf(e, keys, document);
  if (action === 'previousLayout' || action === 'nextLayout') {
    e.preventDefault();
    move((held) => cycle(held, action === 'nextLayout' ? 1 : -1));
    return;
  }
  if (action === 'newLayout') {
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
 * Alt, Ctrl or ⌘ held, nor while the person is typing in a field, nor with the desk's keys switched off.
 *
 * The focus lands on the panel itself (its labelled section), never on a control inside it: a panel whose first control
 * was a text field (the chart's market search) kept every later press, since a key in a field is the field's, and one
 * whose first control was a menu key (the account panel's ⋮) opened its menu on the next press (issue 13363). Tab goes on
 * from the panel into its controls. The order is each panel's place with its column unscrolled, since moving to the panel
 * below a column's window scrolls that column. Without Shift, ↑ and ↓ are the row key (`rowKey`).
 */
export function panelKey(e: KeyboardEvent, room: HTMLElement | null) {
  if (!e.shiftKey) return rowKey(e, room);
  const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (!step || !e.shiftKey || e.altKey || !deskKeysOn() || e.metaKey || e.ctrlKey || typing(e.target) || !room) return;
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

/** A control that walks its own items with the arrows (a menu, tabs, a radio group, a chip group): its arrows stay its own. */
const OWN_ARROWS =
  '[role="menu"], [role="menubar"], [role="listbox"], [role="radiogroup"], [role="tablist"], [role="group"], [role="slider"], [role="spinbutton"], [role="tree"], [role="combobox"]';

/**
 * The row key (S08's "Select row"): with the focus in a panel whose grid has a picked row (the watchlist), ↑ or ↓ picks
 * the row before or after it, exactly as a press on that row's own key does, and the focus goes to that key so the next
 * press goes on from there and a reader hears the row. It steps only among rows of the picked row's kind (a watchlist's
 * spot pair opens its own desk on a press, so a walk down the list never leaves this desk) and stops at the ends. Through
 * the desk's one check (`keysBlocked`): not while the person types in a field, with a dialog open or the desk's keys off;
 * never with Shift (the panel keys), Alt (the layout keys), Ctrl or ⌘ held, nor inside a control that walks its own items
 * with the arrows. A panel with no picked row keeps its arrows for scrolling.
 */
function rowKey(e: KeyboardEvent, room: HTMLElement | null) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step || e.shiftKey || e.altKey || !room || keysBlocked(e, document)) return;
  const at = document.activeElement;
  const panel = at instanceof HTMLElement && room.contains(at) ? at.closest<HTMLElement>('[data-panel]') : null;
  if (!panel || at!.closest(OWN_ARROWS)) return;
  const picked = panel.querySelector<HTMLElement>('[role="grid"] tbody tr[aria-selected="true"]');
  const grid = picked?.closest('[role="grid"]');
  if (!picked || !grid) return;
  const kind = picked.dataset.kind;
  const rows = [...grid.querySelectorAll<HTMLElement>('tbody tr[aria-selected]')].filter(
    (row) => (kind === undefined || row.dataset.kind === kind) && row.querySelector('button[aria-pressed]') !== null,
  );
  const next = rows[rows.indexOf(picked) + step];
  e.preventDefault();
  if (!next) return;
  const pickKey = next.querySelector<HTMLButtonElement>('button[aria-pressed]')!;
  pickKey.click();
  pickKey.focus();
}
