// @vitest-environment happy-dom
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

type PanelKey = (e: KeyboardEvent, room: HTMLElement | null) => void;

/** The desk's widget keys, wherever the desk keeps them (the desk moved from screens/trade to features/trade/screen). */
const modules = import.meta.glob(['./frame/frame-keys.ts', '../../../../screens/trade/perps/PerpsFrame.tsx'], { eager: true });
const panelKey = Object.values(modules)
  .map((m) => (m as { panelKey?: PanelKey }).panelKey)
  .find((f): f is PanelKey => typeof f === 'function')!;

/** What a panel may hold first: a text field, a menu key, a plain key or a link; or nothing to press at all. */
type Control = 'field' | 'menu' | 'button' | 'link';
type Panel = { labelled: boolean; controls: Control[] };
const CONTROL: Record<Control, string> = {
  field: '<input />',
  menu: '<button aria-haspopup="menu">⋮</button>',
  button: '<button>Go</button>',
  link: '<a href="#x">More</a>',
};

const panelArb = fc.record({
  labelled: fc.boolean(),
  controls: fc.array(fc.constantFrom<Control>('field', 'menu', 'button', 'link'), { maxLength: 3 }),
});
const pressArb = fc.constantFrom('ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft');

function drawRoom(panels: Panel[]) {
  const room = document.createElement('div');
  room.innerHTML = panels
    .map(({ labelled, controls }, i) => {
      const inner = controls.map((c) => CONTROL[c]).join('');
      return `<div data-panel="p${i}">${labelled ? `<section aria-label="Panel ${i}">${inner}</section>` : inner}</div>`;
    })
    .join('');
  document.body.append(room);
  return room;
}

describe('Shift with an arrow moves between the desk panels', () => {
  // Catches: the widget keys focusing a panel's first control instead of the panel itself, so a panel opening with a text
  // field keeps every later press and one opening with a menu key opens its menu; types and lint cannot see where focus
  // lands, and the example tests draw one fixed desk whose panels the regression may happen to suit.
  it('each press lands on the next panel round the desk, on the panel itself, pressing nothing', () => {
    fc.assert(
      fc.property(
        fc.array(panelArb, { minLength: 1, maxLength: 5 }),
        fc.array(pressArb, { minLength: 1, maxLength: 10 }),
        (panels, presses) => {
          (document.activeElement as HTMLElement | null)?.blur?.();
          const room = drawRoom(panels);
          let clicks = 0;
          room.addEventListener('click', () => (clicks += 1), true);
          try {
            let at = -1;
            for (const key of presses) {
              const step = key === 'ArrowDown' || key === 'ArrowRight' ? 1 : -1;
              at = at === -1 ? (step > 0 ? 0 : panels.length - 1) : (at + step + panels.length) % panels.length;
              const e = new KeyboardEvent('keydown', { key, shiftKey: true, bubbles: true, cancelable: true });
              (document.activeElement ?? document.body).dispatchEvent(e);
              panelKey(e, room);
              const slot = room.querySelector<HTMLElement>(`[data-panel="p${at}"]`)!;
              const landed = document.activeElement as HTMLElement;
              expect(e.defaultPrevented).toBe(true);
              expect(slot.contains(landed), `press ${key} should land in panel ${at}`).toBe(true);
              // The panel itself (its labelled section, or its place): never a field, menu key or other control inside it.
              expect(landed === slot || landed.matches('section[aria-label]'), `landed on <${landed.tagName.toLowerCase()}>`).toBe(true);
            }
            expect(clicks).toBe(0);
          } finally {
            room.remove();
          }
        },
      ),
      { includeErrorInReport: true, seed: Math.floor(Math.random() * 0x7fffffff) },
    );
  });
});
