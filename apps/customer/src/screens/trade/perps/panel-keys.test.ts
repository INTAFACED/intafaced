// @vitest-environment happy-dom
// The desk's widget keys (#12903, the redesign's S08): Shift with an arrow moves the focus to the next or previous panel
// in reading order, round from the last to the first. It presses nothing, does nothing with Alt, Ctrl or ⌘ held, and
// nothing while the person types in a field.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { panelKey } from './PerpsFrame';

let room: HTMLDivElement;
const pressed = vi.fn();
beforeEach(() => {
  room = document.createElement('div');
  room.innerHTML = `
    <div data-panel="chart"><button data-testid="chart-key">Chart</button></div>
    <div data-panel="ticket"><input data-testid="size" /><button data-testid="buy">Buy</button></div>
    <div data-panel="empty"><p>No positions</p></div>`;
  document.body.append(room);
  room.querySelectorAll('button').forEach((b) => b.addEventListener('click', pressed));
  pressed.mockReset();
});
afterEach(() => room.remove());

const el = (id: string) => room.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const panel = (id: string) => room.querySelector<HTMLElement>(`[data-panel="${id}"]`)!;
const key = (target: HTMLElement, init: KeyboardEventInit) => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  panelKey(e, room);
  return e;
};

describe('Shift with an arrow moves between panels', () => {
  it('↓ and → go to the next panel, ↑ and ← to the one before, round the ends', () => {
    el('chart-key').focus();
    key(el('chart-key'), { key: 'ArrowDown', shiftKey: true });
    expect(document.activeElement).toBe(el('size'));
    key(el('buy'), { key: 'ArrowRight', shiftKey: true });
    // A panel with nothing to press takes the focus itself.
    expect(document.activeElement).toBe(panel('empty'));
    key(panel('empty'), { key: 'ArrowDown', shiftKey: true });
    expect(document.activeElement).toBe(el('chart-key'));
    key(el('chart-key'), { key: 'ArrowUp', shiftKey: true });
    expect(document.activeElement).toBe(panel('empty'));
    key(panel('empty'), { key: 'ArrowLeft', shiftKey: true });
    expect(document.activeElement).toBe(el('size'));
    expect(pressed).not.toHaveBeenCalled();
  });

  it('does nothing while the person types in a field', () => {
    el('size').focus();
    const e = key(el('size'), { key: 'ArrowDown', shiftKey: true });
    expect(document.activeElement).toBe(el('size'));
    expect(e.defaultPrevented).toBe(false);
  });

  it('does nothing with Alt, Ctrl or ⌘ held, or without Shift', () => {
    el('chart-key').focus();
    for (const init of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: false }]) {
      key(el('chart-key'), { key: 'ArrowDown', shiftKey: true, ...init });
      expect(document.activeElement).toBe(el('chart-key'));
    }
  });
});
