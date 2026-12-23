import { typing } from '../../../../../shared/typing';
import { deskKeysOn, keyActionOf, keysBlocked, type DeskKeys } from '../desk-keys';
import { cycle, jump, type PerpLayouts } from '../layouts';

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

export type Keyed = { back: HTMLElement | null; focusFirst: boolean; first: HTMLButtonElement | null };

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

const OWN_ARROWS =
  '[role="menu"], [role="menubar"], [role="listbox"], [role="radiogroup"], [role="tablist"], [role="group"], [role="slider"], [role="spinbutton"], [role="tree"], [role="combobox"]';

function rowKey(e: KeyboardEvent, room: HTMLElement | null) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step || e.shiftKey || e.altKey || !room || keysBlocked(e, document)) return;
  const at = document.activeElement;
  const panel = at instanceof HTMLElement && room.contains(at) ? at.closest<HTMLElement>('[data-panel]') : null;
  if (!panel || at!.closest(OWN_ARROWS)) return;
  const ownRow = panel.querySelector<HTMLElement>('[role="grid"] tbody tr[tabindex="0"]');
  if (ownRow && !panel.querySelector('[role="grid"] tbody button[aria-pressed]')) {
    if (at!.closest('[role="grid"]')) return;
    e.preventDefault();
    ownRow.focus();
    return;
  }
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
