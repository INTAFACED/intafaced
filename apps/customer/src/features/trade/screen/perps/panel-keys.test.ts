// @vitest-environment happy-dom
// The desk's widget keys (the redesign's S08): Shift with an arrow moves the focus to the next or previous panel
// in reading order, round from the last to the first. It presses nothing, does nothing with Alt, Ctrl or ⌘ held, and
// nothing while the person types in a field. The focus lands on the panel itself, never a control in it: a field kept
// every later press, and a menu key opened its menu on the next (issue 13363).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { panelKey } from './frame/frame-keys';
import { savePreferences } from '../../../../shared/preferences';

let room: HTMLDivElement;
const pressed = vi.fn();
beforeEach(() => {
  room = document.createElement('div');
  room.innerHTML = `
    <div data-panel="chart"><section aria-label="Chart" data-testid="chart"><input data-testid="search" /><button data-testid="chart-key">Chart</button></section></div>
    <div data-panel="ticket"><section aria-label="Order" data-testid="ticket"><button aria-haspopup="menu" data-testid="menu">⋮</button><input data-testid="size" /><button data-testid="buy">Buy</button></section></div>
    <div data-panel="empty"><p>No positions</p></div>`;
  document.body.append(room);
  room.querySelectorAll('button').forEach((b) => b.addEventListener('click', pressed));
  pressed.mockReset();
});
afterEach(() => room.remove());

const el = (id: string) => room.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const panel = (id: string) => room.querySelector<HTMLElement>(`[data-panel="${id}"]`)!;
const section = (id: string) => el(id);
const key = (target: HTMLElement, init: KeyboardEventInit) => {
  const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(e);
  panelKey(e, room);
  return e;
};

describe('Shift with an arrow moves between panels', () => {
  it('↓ and → go to the next panel, ↑ and ← to the one before, round the ends, each landing on the panel itself', () => {
    el('chart-key').focus();
    key(el('chart-key'), { key: 'ArrowDown', shiftKey: true });
    expect(document.activeElement).toBe(section('ticket'));
    key(section('ticket'), { key: 'ArrowRight', shiftKey: true });
    // A panel drawn without its labelled section takes the focus on its place.
    expect(document.activeElement).toBe(panel('empty'));
    key(panel('empty'), { key: 'ArrowDown', shiftKey: true });
    expect(document.activeElement).toBe(section('chart'));
    key(section('chart'), { key: 'ArrowUp', shiftKey: true });
    expect(document.activeElement).toBe(panel('empty'));
    key(panel('empty'), { key: 'ArrowLeft', shiftKey: true });
    expect(document.activeElement).toBe(section('ticket'));
    expect(pressed).not.toHaveBeenCalled();
  });

  it('never stops in a panel whose first control is a field or a menu key', () => {
    section('chart').tabIndex = -1;
    section('chart').focus();
    for (const want of ['ticket', 'empty', 'chart', 'ticket']) {
      const from = document.activeElement as HTMLElement;
      const e = key(from, { key: 'ArrowDown', shiftKey: true });
      expect(e.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(want === 'empty' ? panel('empty') : section(want));
    }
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

  it("does nothing with the desk's keys switched off", () => {
    el('chart-key').focus();
    savePreferences({ deskKeys: false });
    try {
      const e = key(el('chart-key'), { key: 'ArrowDown', shiftKey: true });
      expect(document.activeElement).toBe(el('chart-key'));
      expect(e.defaultPrevented).toBe(false);
    } finally {
      savePreferences({ deskKeys: true });
    }
  });
});
