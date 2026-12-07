// @vitest-environment happy-dom
import { host, render, perps } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';

describe('/trade/perps, the new perp desk', () => {
  it('puts the preset back from the menu after a panel was removed and a border moved, not greyed out for good (#13358)', () => {
    render(perps());
    const frame = host.querySelector<HTMLElement>('[data-testid="perps-frame"]')!;
    const start = frame.style.gridTemplateColumns;
    const panels = () => [...frame.querySelectorAll('section.pd-panel')].map((el) => el.getAttribute('data-testid')).sort();
    const preset = panels();
    const menuOf = (testId: string) => {
      act(() => host.querySelector<HTMLButtonElement>(`[data-testid="${testId}"] button[aria-haspopup="menu"]:not(.pd-link-key)`)!.click());
      return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    };
    // A border moved, then the recent orders removed from their own menu.
    const border = host.querySelector<HTMLElement>('[aria-label="Resize the order column"]')!;
    act(() => border.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    const remove = menuOf('perps-orders').find((el) => el.textContent === 'Remove panel')!;
    act(() => remove.click());
    expect(host.querySelector('[data-testid="perps-orders"]')).toBeNull();
    // The menu's last item, the reset, can still act, and puts the preset's panels and borders back.
    const reset = menuOf('perps-chart').at(-1)!;
    expect(reset.getAttribute('aria-disabled')).not.toBe('true');
    act(() => reset.click());
    expect(panels()).toEqual(preset);
    expect(frame.style.gridTemplateColumns).toBe(start);
  });
});
