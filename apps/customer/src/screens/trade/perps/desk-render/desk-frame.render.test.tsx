// @vitest-environment happy-dom
import { mockState, host, root, render, perps, textOf, labelOf } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import PerpsScreen from '..';

describe('/trade/perps, the new perp desk', () => {
  it('with no wallet, the account panel carries the key that makes one; with a wallet, it is gone (#12856)', () => {
    const keys = () => [...host.querySelectorAll('[data-testid="perps-account"] :is(a, button)')].map(textOf);
    mockState.owner = null;
    render(perps());
    expect(keys()).toContain('Make a wallet to trade');
    mockState.owner = '0x1111111111111111111111111111111111111111';
    act(() => root!.render(<PerpsScreen key="connected" path="/trade/perps" search="?symbol=BTC-PERP" params={{}} />));
    expect(keys()).not.toContain('Make a wallet to trade');
  });

  it('heads each panel that follows a market with a search field showing it, and every panel with a ⋮ menu (#12038)', () => {
    render(perps());
    const all = () => [...host.querySelectorAll('[data-testid^="perps-"] > .pd-panel-head')];
    expect(all()).toHaveLength(6);
    for (const head of all()) expect(head.querySelector('button[aria-label="Panel menu"]')).not.toBeNull();
    // The chart, the recent orders, the positions and the ticket; the account and the markets list follow no one market.
    const heads = () => all().filter((head) => head.querySelector('.pd-panel-search'));
    expect(heads()).toHaveLength(4);
    for (const head of heads()) {
      const field = head.querySelector<HTMLInputElement>('input[type="text"]');
      expect(field?.value).toBe('BTC-PERP');
      expect(labelOf(field!)).toBe('Search markets');
      expect(head.querySelector('[data-part="before"] svg')).not.toBeNull();
      const more = head.querySelector('button[aria-haspopup="menu"]:not(.pd-link-key)');
      expect(more?.getAttribute('aria-label')).toBe('Panel menu');
      expect(more?.querySelector('svg')).not.toBeNull();
    }
    // A market typed in one panel's field, any case, and chosen with Enter: every linked panel follows it.
    const field = heads()[0]!.querySelector<HTMLInputElement>('input')!;
    const type = (value: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
    act(() => field.dispatchEvent(new FocusEvent('focus')));
    type('eth');
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    for (const head of heads()) expect(head.querySelector('input')!.value).toBe('ETH-PERP');
    expect(host.querySelector('[data-testid="perps-ticket"]')!.textContent).toContain('ETH');
    expect(new URLSearchParams(location.search).get('symbol')).toBe('ETH-PERP');
    // A name no market has leaves the market as it was, and Escape puts the field back.
    type('NOPE');
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    for (const head of heads()) expect(head.querySelector('input')!.value).toBe('ETH-PERP');
    // The menu's Reset layout puts every border back where the preset has it.
    const frame = host.querySelector<HTMLElement>('[data-testid="perps-frame"]')!;
    const start = frame.style.gridTemplateColumns;
    const border = host.querySelector<HTMLElement>('[aria-label="Resize the order column"]')!;
    act(() => border.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(frame.style.gridTemplateColumns).not.toBe(start);
    act(() => heads()[0]!.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]:not(.pd-link-key)')!.click());
    const reset = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => el.textContent === 'Reset layout');
    expect(reset?.closest('[data-palette="lime-a"]')).not.toBeNull();
    act(() => reset!.click());
    expect(frame.style.gridTemplateColumns).toBe(start);
  });

  it('makes the link square of a panel that can change its group a key opening the groups to join (#13829)', () => {
    render(perps());
    const ticket = () => host.querySelector('[data-testid="perps-ticket"]')!;
    const key = ticket().querySelector<HTMLButtonElement>('.pd-panel-head button.pd-link-key');
    expect(key).not.toBeNull();
    expect(key!.getAttribute('aria-haspopup')).toBe('menu');
    const group = ticket().querySelector('.pd-panel-head .color-chip')!.getAttribute('data-group');
    expect(key!.getAttribute('aria-label')).toBe(`Link group ${group}, on BTC-PERP`);
    act(() => key!.click());
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((el) => el.textContent)).toContain(`Link group ${group} (in use)`);
    const join = items.find((el) => /^Link to group \d$/.test(el.textContent ?? ''))!;
    const to = join.textContent!.slice(-1);
    act(() => join.click());
    expect(ticket().querySelector('.pd-panel-head .color-chip')!.getAttribute('data-group')).toBe(to);
    // The account panel follows no market, so it has no square at all.
    expect(host.querySelector('[data-testid="perps-account"] .pd-link-key')).toBeNull();
  });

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
