// @vitest-environment happy-dom
import {
  mockState,
  host,
  root,
  render,
  unframed,
  perps,
  type Entry,
  textOf,
  labelOf,
  found,
  press,
  setRoot,
} from '../testing/desk-render.test-util';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import PerpsScreen from '..';
import selectors from '../../../../../../scripts/futures-selectors.json';

const entries = (selectors as { entries: Entry[] }).entries.filter((e) => !(e.name ?? '').includes('${'));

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

  it('shows on its default preset every name of the selector contract that its widgets draw unframed, none in a hidden tab', () => {
    render(unframed());
    const drawn = entries.filter((e) => found(host, e));
    act(() => root!.unmount());
    setRoot(null);
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (media) => ({ matches: true, media, addEventListener() {}, removeEventListener() {} }) as never,
    );
    render(perps());
    const shownOnLimit = drawn.filter((e) => found(host, e));
    press(host.querySelector('[data-testid="venue-order-types"] [role="combobox"]'));
    press([...host.querySelectorAll('[data-testid="venue-order-types"] [role="option"]')].find((o) => o.textContent === 'Market'));
    press([...host.querySelectorAll('[data-testid="venue-ticket"] button')].find((b) => b.textContent === 'More order options'));
    press(host.querySelector('[data-testid="venue-order-types"] [role="combobox"]'));
    const listed = [...host.querySelectorAll('[data-testid="venue-order-types"] [role="option"][aria-disabled="true"]')].map(
      (o) => o.textContent ?? '',
    );
    const missing = drawn
      .filter((e) => !found(host, e) && !shownOnLimit.includes(e) && !listed.some((o) => e.name && o.startsWith(`${e.name}:`)))
      .map((e) => `${e.kind} ${e.role ?? ''} ${e.name ?? ''}`.trim());
    expect(missing).toEqual([]);
    expect(drawn.length).toBeGreaterThan(40);
  });

  it('docks the account over the markets, the chart over the positions and the recent orders, and the ticket beside them, with resizable borders', () => {
    render(perps());
    for (const id of [
      'perps-account',
      'perps-markets',
      'perps-chart',
      'perps-orders',
      'perps-blotter',
      'perps-ticket',
      'perps-totals',
      'perps-bar',
    ])
      expect(host.querySelector(`[data-testid="${id}"]`), id).not.toBeNull();
    expect(host.querySelector('[data-testid="perps-markets"] [data-testid="venue-contract-list"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="perps-blotter"] [data-testid="venue-blotter"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="perps-ticket"] [data-testid="venue-ticket"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="perps-account"] [data-testid="perps-totals"] .xd-risk-row')).not.toBeNull();
    const borders = [...host.querySelectorAll('[role="separator"]')];
    expect(borders.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Resize Account and Markets',
      'Resize the markets column',
      'Resize the chart and the positions',
      'Resize Positions and orders and Recent orders',
      'Resize the order column',
    ]);
    const frame = host.querySelector<HTMLElement>('[data-testid="perps-frame"]')!;
    const before = frame.style.gridTemplateColumns;
    act(() => borders[4]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(frame.style.gridTemplateColumns).not.toBe(before);
    act(() => borders[4]!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(frame.style.gridTemplateColumns).toBe(before);
  });

  it('heads each panel that follows a market with a search field showing it, and every panel with a ⋮ menu (#12038)', () => {
    render(perps());
    const all = () => [...host.querySelectorAll('[data-testid^="perps-"] > .pd-panel-head')];
    expect(all()).toHaveLength(6);
    for (const head of all()) expect(head.querySelector('button[aria-label="Panel menu"]')).not.toBeNull();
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
    type('NOPE');
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    for (const head of heads()) expect(head.querySelector('input')!.value).toBe('ETH-PERP');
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
    const items = [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    expect(items.map((el) => el.querySelector('.color-chip')?.getAttribute('data-group'))).toEqual(['1', '2', '3', '4']);
    expect(items.filter((el) => el.getAttribute('aria-checked') === 'true').map((el) => el.textContent)).toEqual([
      `Link group ${group}BTC-PERP`,
    ]);
    const join = items.find((el) => el.getAttribute('aria-checked') === 'false')!;
    const to = join.querySelector('.color-chip')!.getAttribute('data-group')!;
    expect(join.textContent).toMatch(new RegExp(`^Link to group ${to}`));
    act(() => join.click());
    expect(ticket().querySelector('.pd-panel-head .color-chip')!.getAttribute('data-group')).toBe(to);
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
    const border = host.querySelector<HTMLElement>('[aria-label="Resize the order column"]')!;
    act(() => border.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    const remove = menuOf('perps-orders').find((el) => el.textContent === 'Remove panel')!;
    act(() => remove.click());
    expect(host.querySelector('[data-testid="perps-orders"]')).toBeNull();
    const reset = menuOf('perps-chart').at(-1)!;
    expect(reset.getAttribute('aria-disabled')).not.toBe('true');
    act(() => reset.click());
    expect(panels()).toEqual(preset);
    expect(frame.style.gridTemplateColumns).toBe(start);
  });

  it('fits the window: its height leaves out the space the page keeps below the frame, so the page never scrolls', () => {
    const TOP = 126;
    const GUTTER = 24;
    const box = (top: number, bottom: number) =>
      ({ top, bottom, left: 0, right: 1440, width: 1440, height: bottom - top, x: 0, y: top }) as DOMRect;
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.tagName === 'MAIN') return box(0, 900 + GUTTER);
      if (this.querySelector(':scope > [data-testid="perps-frame"]')) return box(TOP, 900);
      return box(0, 0);
    });
    render(<main>{perps()}</main>);
    const room = host.querySelector<HTMLElement>('[data-testid="perps-frame"]')!.parentElement!;
    expect(room.style.getPropertyValue('--pd-top')).toBe(`${TOP}px`);
    expect(room.style.getPropertyValue('--pd-below')).toBe(`${GUTTER}px`);
    const css = readFileSync(join(process.cwd(), 'src/features/trade/screen/perps/perps.css'), 'utf8');
    expect(css).toMatch(/block-size: calc\(100dvh - var\(--pd-top, 0rem\) - var\(--pd-below, 0rem\)\);/);
    rect.mockRestore();
  });

  it('keeps Lime A on every dialog and popover opened from the desk', { timeout: 210_000 }, () => {
    window.print = vi.fn();
    render(perps());
    const opened = new Map<Element, boolean>();
    const overlays = () => [
      ...document.body.querySelectorAll('dialog, [role="dialog"], [role="alertdialog"], [popover], [role="menu"], [role="listbox"]'),
    ];
    const before = new Set(overlays());
    for (const input of host.querySelectorAll<HTMLInputElement>('[data-testid="perps-ticket"] input')) {
      if (!/size/i.test(input.getAttribute('aria-label') ?? input.labels?.[0]?.textContent ?? '')) continue;
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '0.1');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    const pressed = new Set<string>();
    const keyOf = (b: HTMLButtonElement) =>
      `${b.closest('[data-testid]')?.getAttribute('data-testid') ?? ''}|${b.getAttribute('aria-label') ?? b.textContent ?? ''}`;
    for (let round = 0; round < 400; round++) {
      const next = [...host.querySelectorAll<HTMLButtonElement>('button:not([disabled])')].reverse().find((b) => !pressed.has(keyOf(b)));
      if (!next) break;
      pressed.add(keyOf(next));
      act(() => next.click());
      for (const el of overlays()) if (!before.has(el) && !opened.has(el)) opened.set(el, el.closest('[data-palette="lime-a"]') !== null);
    }
    const outside = [...opened]
      .filter(([, inScope]) => !inScope)
      .map(([el]) => el.getAttribute('aria-label') ?? el.outerHTML.slice(0, 120));
    expect(outside).toEqual([]);
    expect(opened.size).toBeGreaterThanOrEqual(4);
    const css = readFileSync(join(process.cwd(), '../../packages/ui/src/lit/lit.css'), 'utf8');
    const scope = css.slice(css.indexOf("[data-palette='lime-a'] {"));
    expect(scope.slice(0, scope.indexOf('}'))).toMatch(/--lit-primary-bg: #3ce0a0;/i);
  });
});
