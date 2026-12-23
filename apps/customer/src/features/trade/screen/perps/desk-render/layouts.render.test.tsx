// @vitest-environment happy-dom
import { mockState, host, root, render, perps, press, key, pick, typeInto, setRoot } from '../testing/desk-render.test-util';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSession } from '../../../../session';
import PerpsScreen from '..';
import { LAYOUTS_KEY } from '../layouts-book';

const tabs = () => [...host.querySelectorAll<HTMLElement>('[data-testid="perps-layouts"] .tab-main')].map((b) => b.textContent);

const shownTab = () => host.querySelector('[data-testid="perps-layouts"] [aria-current="true"]')?.textContent;

const panelMarket = (testId: string) => host.querySelector<HTMLInputElement>(`[data-testid="${testId}"] .pd-panel-search input`)?.value;

const kept = () => JSON.parse(localStorage.getItem(LAYOUTS_KEY) ?? 'null') as { layouts: { id: string; name: string }[]; active: string };

const { api } = useSession();
afterEach(() => void Reflect.deleteProperty(api, 'call'));

describe("/trade/perps's layouts", () => {
  it('keeps the same perpetual ticket in view on the Options layout: the option ticket opens over the desk', () => {
    render(perps());
    const perpTicket = () => host.querySelector('[data-testid="venue-ticket"]');
    const kept = perpTicket();
    expect(kept).not.toBeNull();
    press(host.querySelector('[data-testid="perps-layout-options"] .tab-main'));
    expect(perpTicket()).toBe(kept);
    expect(kept!.closest('[hidden]')).toBeNull();
    press(host.querySelector('[data-testid="perps-layout-trade"] .tab-main'));
    expect(perpTicket()).toBe(kept);
  });

  it('Escape closes the new-layout popover wherever focus is: on + after a click, or nowhere after Alt+N (#12293)', () => {
    render(perps());
    const add = host.querySelector<HTMLButtonElement>('[data-testid="perps-layout-add"]')!;
    act(() => add.focus());
    press(add);
    expect(host.querySelector('[data-testid="perps-presets"]')).not.toBeNull();
    act(() => add.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })));
    expect(host.querySelector('[data-testid="perps-presets"]')).toBeNull();
    expect(add.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(add);
    act(() => add.blur());
    key({ key: 'ñ', code: 'KeyN', altKey: true });
    expect(host.querySelector('[data-testid="perps-presets"]')).not.toBeNull();
    act(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })));
    expect(host.querySelector('[data-testid="perps-presets"]')).toBeNull();
    press(add);
    const scratch = host.querySelector<HTMLButtonElement>('[data-testid="perps-preset-scratch"]')!;
    act(() => scratch.focus());
    act(() => scratch.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })));
    expect(host.querySelector('[data-testid="perps-presets"]')).toBeNull();
    expect(document.activeElement).toBe(add);
  });

  it('Alt+N puts focus on the first new layout choice, and Escape takes focus back to where it was (#13517)', () => {
    render(perps());
    const clear = host.querySelector<HTMLButtonElement>('[data-testid="venue-ticket"] button')!;
    act(() => clear.focus());
    act(() => clear.dispatchEvent(new KeyboardEvent('keydown', { key: 'ñ', code: 'KeyN', altKey: true, bubbles: true })));
    const scratch = host.querySelector<HTMLButtonElement>('[data-testid="perps-preset-scratch"]')!;
    expect(scratch).not.toBeNull();
    expect(document.activeElement).toBe(scratch);
    act(() => scratch.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })));
    expect(host.querySelector('[data-testid="perps-presets"]')).toBeNull();
    expect(document.activeElement).toBe(clear);
    act(() => clear.blur());
    key({ key: 'ñ', code: 'KeyN', altKey: true });
    expect(document.activeElement).toBe(host.querySelector('[data-testid="perps-preset-scratch"]'));
    act(() => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })));
    expect(host.querySelector('[data-testid="perps-presets"]')).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('+ opens the new-layout popover: from scratch or one of the presets; a layout is renamed and deleted; all of it kept on the device', () => {
    render(perps());
    press(host.querySelector('[data-testid="perps-layout-add"]'));
    const popover = host.querySelector('[data-testid="perps-presets"]')!;
    expect(popover.getAttribute('role')).toBe('dialog');
    expect(popover.closest('[data-palette="lime-a"]')).not.toBeNull();
    expect([...popover.querySelectorAll('.lo-preset-title')].map((el) => el.textContent)).toEqual([
      'Start from scratch',
      'Summit',
      'Scalping',
      'Two linked charts',
      'Four timeframes',
      'Swing trading',
      'Trade',
      'Chart focus',
      'Two charts',
      'Scanner',
      'P&L',
      'Options',
    ]);
    expect(popover.querySelectorAll('[data-testid="perps-preset-two-charts"] .pd-preset-art > span[data-type="chart"]')).toHaveLength(2);
    press(popover.querySelector('[data-testid="perps-preset-two-charts"]'));
    expect(host.querySelector('[data-testid="perps-presets"]')).toBeNull();
    expect(tabs()).toEqual(['Trade', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options', 'Two charts 2']);
    expect(shownTab()).toBe('Two charts 2');
    expect(host.querySelector('[data-testid="perps-chart-2"]')).not.toBeNull();
    key({ key: 'ñ', code: 'KeyN', altKey: true });
    press(host.querySelector('[data-testid="perps-preset-scratch"]'));
    expect(shownTab()).toBe('New layout');
    expect([...host.querySelectorAll('[data-testid="perps-frame"] section.pd-panel')].map((el) => el.getAttribute('data-testid'))).toEqual([
      'perps-blotter',
    ]);
    pick(host.querySelector('[data-testid="perps-layout-layout-8"] button[aria-haspopup="menu"]'), 'perps-rename-layout-8');
    const dialog = host.querySelector<HTMLElement>('[data-testid="perps-rename"]')!;
    expect(dialog.closest('[data-palette="lime-a"]')).not.toBeNull();
    const input = dialog.querySelector<HTMLInputElement>('input')!;
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 'New layout'.length]);
    typeInto(input, 'two CHARTS');
    act(() => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(dialog.textContent).toContain('Another layout has this name.');
    expect(tabs()).toContain('New layout');
    typeInto(input, '  Scalp ');
    act(() => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(host.querySelector('[data-testid="perps-rename"]')).toBeNull();
    expect(tabs()).toEqual(['Trade', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options', 'Two charts 2', 'Scalp']);
    pick(host.querySelector('[data-testid="perps-layout-layout-8"] button[aria-haspopup="menu"]'), 'perps-delete-layout-8');
    expect(host.querySelector('[role="alertdialog"]')?.textContent).toContain('Delete Scalp?');
    press(host.querySelector('[data-testid="perps-delete-confirm"]'));
    expect(tabs()).toEqual(['Trade', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options', 'Two charts 2']);
    expect(shownTab()).toBe('Two charts 2');
    expect(kept().layouts.map((one) => one.name)).toEqual([
      'Trade',
      'Chart focus',
      'Two charts',
      'Scanner',
      'P&L',
      'Options',
      'Two charts 2',
    ]);
    expect(kept().active).toBe('layout-7');
    act(() => root!.unmount());
    setRoot(null);
    render(perps());
    expect(tabs()).toEqual(['Trade', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options', 'Two charts 2']);
    expect(shownTab()).toBe('Two charts 2');
  });

  // Catches: changing a copied chart can retarget the order or overwrite the source. Both broken layouts still pass the saved schema.
  it('opens an independent copy and restores each layout with its own chart after reload', () => {
    render(perps());
    press(host.querySelector('[data-testid="perps-layout-add"]'));
    press(host.querySelector('[data-testid="perps-preset-summit"]'));
    const original = kept().active;
    const ticket = host.querySelector('[data-testid="venue-ticket"]');
    const menu = host.querySelector(`[data-testid="perps-layout-${original}"] button[aria-haspopup="menu"]`);
    pick(menu, `perps-duplicate-${original}`);
    expect(shownTab()).toBe('Summit 2');
    expect(kept().active).not.toBe(original);
    pick(host.querySelector('[data-testid="perps-chart"] button[aria-label="Panel menu"]'), 'perps-chart-duplicate');
    expect(host.querySelector('[data-testid="venue-ticket"]')).toBe(ticket);
    const interval = (id: string) => host.querySelector(`[data-testid="${id}"] [data-testid="perps-chart-interval"]`);
    expect(interval('perps-chart-2')?.getAttribute('aria-label')).toBe(interval('perps-chart')?.getAttribute('aria-label'));
    pick(interval('perps-chart-2'), 'perps-chart-interval-4h');
    expect(interval('perps-chart')?.getAttribute('aria-label')).not.toMatch(/4h/);
    act(() => root!.unmount());
    setRoot(null);
    render(perps());
    expect(shownTab()).toBe('Summit 2');
    expect(interval('perps-chart-2')?.getAttribute('aria-label')).toMatch(/4h/);
    press(host.querySelector(`[data-testid="perps-layout-${original}"] .tab-main`));
    expect(shownTab()).toBe('Summit');
    expect(interval('perps-chart-2')).toBeNull();
  });

  it('Option, Ctrl or Cmd with an arrow on a focused border leaves the border where it is: Option switches the layout (#13056)', () => {
    render(perps());
    const frame = () => host.querySelector<HTMLElement>('[data-testid="perps-frame"]')!;
    expect(frame().style.gridTemplateColumns).toMatch(/^18fr .* 6fr$/);
    const ticketBorder = host.querySelector<HTMLElement>('[aria-label="Resize the order column"]')!;
    act(() => ticketBorder.focus());
    act(() =>
      ticketBorder.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', altKey: true, bubbles: true })),
    );
    expect(shownTab()).toBe('Chart focus');
    key({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true });
    expect(shownTab()).toBe('Trade');
    expect(frame().style.gridTemplateColumns).toMatch(/^18fr .* 6fr$/);
    for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
      const border = host.querySelector<HTMLElement>('[aria-label="Resize the order column"]')!;
      act(() => border.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, ...mod })));
      expect(frame().style.gridTemplateColumns, JSON.stringify(mod)).toMatch(/^18fr .* 6fr$/);
    }
    act(() => root!.unmount());
    setRoot(null);
    render(perps());
    expect(frame().style.gridTemplateColumns).toMatch(/^18fr .* 6fr$/);
  });

  it("a symbol change reaches only its link group; one that reaches the order's group moves the ticket, which drops what it prepared and prepares again", () => {
    history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP');
    render(perps());
    key({ key: '¡', code: 'Digit3', altKey: true });
    const ticketNode = () => host.querySelector('[data-testid="perps-ticket"] [data-testid="venue-ticket"]');
    const before = ticketNode();
    expect(before).not.toBeNull();
    const second = host.querySelector<HTMLInputElement>('[data-testid="perps-chart-2"] .pd-panel-search input')!;
    act(() => second.dispatchEvent(new FocusEvent('focus')));
    typeInto(second, 'sol');
    act(() => second.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(panelMarket('perps-chart-2')).toBe('SOL-PERP');
    expect(panelMarket('perps-chart')).toBe('BTC-PERP');
    expect(panelMarket('perps-ticket')).toBe('BTC-PERP');
    expect(new URLSearchParams(location.search).get('symbol')).toBe('BTC-PERP');
    expect(ticketNode()).toBe(before);
    mockState.reads = [];
    pick(host.querySelector('[data-testid="perps-ticket"] button[aria-label="Panel menu"]'), 'perps-ticket-link-blue');
    expect(panelMarket('perps-ticket')).toBe('SOL-PERP');
    expect(panelMarket('perps-blotter')).toBe('SOL-PERP');
    expect(panelMarket('perps-chart')).toBe('BTC-PERP');
    expect(new URLSearchParams(location.search).get('symbol')).toBe('SOL-PERP');
    expect(ticketNode()).not.toBe(before);
    expect(ticketNode()).not.toBeNull();
    expect(mockState.reads).toContain('best:SOL-PERP');
    expect(host.querySelector('[data-testid="perps-ticket"] .color-chip')?.getAttribute('aria-label')).toBe('Link group 2, on SOL-PERP');
    const first = host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')!;
    act(() => first.dispatchEvent(new FocusEvent('focus')));
    typeInto(first, 'eth');
    act(() => first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(panelMarket('perps-chart')).toBe('ETH-PERP');
    expect(panelMarket('perps-ticket')).toBe('SOL-PERP');
  });

  it('a market picked in the scanner moves its whole link group: the chart, the ticket and the address (#12705)', () => {
    // The scanner reads every market's day of prices, which this test never answers.
    Object.assign(api, { call: () => new Promise(() => undefined) });
    history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP');
    render(perps());
    press(host.querySelector('[data-testid="perps-layout-scanner"] .tab-main'));
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket')]).toEqual(['BTC-PERP', 'BTC-PERP']);
    press([...host.querySelectorAll('[data-testid="perps-scan"] button')].find((b) => b.textContent === 'Top volume'));
    press(host.querySelector('[data-testid="perps-scan"] button[aria-label^="ETH-PERP"]'));
    expect([panelMarket('perps-asset'), panelMarket('perps-chart'), panelMarket('perps-ticket')]).toEqual([
      'ETH-PERP',
      'ETH-PERP',
      'ETH-PERP',
    ]);
    expect(new URLSearchParams(location.search).get('symbol')).toBe('ETH-PERP');
  });

  // Catches: an incoming market from another window erased a half-written order or was replayed after clearing the size.
  it('linked tabs never forward incoming selections or trade over a local draft', () => {
    const postMessage = vi.fn();
    const close = vi.fn();
    let incoming: (message: { data: { colour: string; symbol: string } }) => void;
    class Tab {
      postMessage = postMessage;
      close = close;
      set onmessage(handler: typeof incoming) {
        incoming = handler;
      }
    }
    vi.stubGlobal('BroadcastChannel', Tab);
    try {
      history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP&deskLink=11111111-1111-4111-8111-111111111111');
      render(perps());
      const send = (symbol: string, colour = 'green') => act(() => incoming({ data: { symbol, colour } }));
      const size = host.querySelector<HTMLInputElement>(
        '[data-testid="venue-ticket"] :is(input[data-testid="perps-ticket-size"], [data-testid="perps-ticket-size"] input)',
      )!;
      typeInto(size, '0.3');
      send('ETH-PERP');
      expect(host.querySelector('[data-testid="perps-tab-kept"]')).not.toBeNull();
      expect(panelMarket('perps-ticket')).toBe('BTC-PERP');
      expect(size.value).toBe('0.3');
      typeInto(size, '');
      send('NOT-LISTED');
      send('ETH-PERP', 'unknown');
      expect(panelMarket('perps-ticket')).toBe('BTC-PERP');
      send('SOL-PERP');
      expect(panelMarket('perps-ticket')).toBe('SOL-PERP');
      expect(postMessage).not.toHaveBeenCalled();
      press(host.querySelector('[data-testid="venue-contract-list"] button[aria-label^="ETH-PERP "]'));
      expect(postMessage).toHaveBeenCalledExactlyOnceWith({ colour: 'green', symbol: 'ETH-PERP' });
      pick(host.querySelector('[data-testid="perps-layout-trade"] button[aria-haspopup="menu"]'), 'perps-window-disconnect');
      expect(close).toHaveBeenCalled();
      expect(new URLSearchParams(location.search).has('deskLink')).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('a layout reopens on the market it was left on: chart, ticket and address, by tab, key and reload (#12326)', () => {
    history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP');
    const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
    const chooseOnChart = (text: string) => {
      const field = host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')!;
      act(() => field.dispatchEvent(new FocusEvent('focus')));
      typeInto(field, text);
      act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    };
    const symbol = () => new URLSearchParams(location.search).get('symbol');
    render(atAddress());
    press(host.querySelector('[data-testid="perps-layout-add"]'));
    press(host.querySelector('[data-testid="perps-preset-trade"]'));
    expect(shownTab()).toBe('Trade 2');
    chooseOnChart('eth');
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['ETH-PERP', 'ETH-PERP', 'ETH-PERP']);
    press(host.querySelector('[data-testid="perps-layout-trade"] .tab-main'));
    chooseOnChart('sol');
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['SOL-PERP', 'SOL-PERP', 'SOL-PERP']);
    press(host.querySelector('[data-testid="perps-layout-layout-7"] .tab-main'));
    expect(shownTab()).toBe('Trade 2');
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['ETH-PERP', 'ETH-PERP', 'ETH-PERP']);
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="venue-contract-list"] button[aria-label^="BTC-PERP "]')!.click());
    expect(symbol()).toBe('BTC-PERP');
    key({ key: '¡', code: 'Digit1', altKey: true });
    expect(shownTab()).toBe('Trade');
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['SOL-PERP', 'SOL-PERP', 'SOL-PERP']);
    key({ key: '¡', code: 'Digit7', altKey: true });
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['BTC-PERP', 'BTC-PERP', 'BTC-PERP']);
    act(() => root!.unmount());
    setRoot(null);
    render(atAddress());
    expect(shownTab()).toBe('Trade 2');
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['BTC-PERP', 'BTC-PERP', 'BTC-PERP']);
  });

  it('opened with no symbol in the address, the desk is on the market its layout was left on; a symbol in the link wins', () => {
    history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP');
    const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
    render(atAddress());
    const field = host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')!;
    act(() => field.dispatchEvent(new FocusEvent('focus')));
    typeInto(field, 'sol');
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    for (const [address, market] of [
      ['/trade/perps', 'SOL-PERP'],
      ['/trade/perps?symbol=ETH-PERP', 'ETH-PERP'],
    ] as const) {
      act(() => root!.unmount());
      history.replaceState(null, '', address);
      render(atAddress());
      expect([panelMarket('perps-chart'), panelMarket('perps-ticket')]).toEqual([market, market]);
    }
  });
});
