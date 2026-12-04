// @vitest-environment happy-dom
import { mockState, host, root, render, perps, press, key, pick, typeInto, setRoot } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import PerpsScreen from '..';
import { LAYOUTS_KEY } from '../layouts-book';

// ---- The layouts: presets as tabs, the person's own layouts kept on the device, and panel link groups --------

const tabs = () => [...host.querySelectorAll<HTMLElement>('[data-testid="perps-layouts"] .tab-main')].map((b) => b.textContent);

const shownTab = () => host.querySelector('[data-testid="perps-layouts"] [aria-current="true"]')?.textContent;

const panelMarket = (testId: string) => host.querySelector<HTMLInputElement>(`[data-testid="${testId}"] .pd-panel-search input`)?.value;

const kept = () => JSON.parse(localStorage.getItem(LAYOUTS_KEY) ?? 'null') as { layouts: { id: string; name: string }[]; active: string };

describe("/trade/perps's layouts", () => {
  // Six presets drawn in turn: about a second alone, past 5s when one job runs every test file.
  it('shows the presets as layout tabs, each drawing its own panels; Alt with the arrows or a number switches', { timeout: 60_000 }, () => {
    render(perps());
    expect(tabs()).toEqual(['Trade', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options']);
    expect(shownTab()).toBe('Trade');
    const panels = () =>
      [...host.querySelectorAll('[data-testid="perps-frame"] section.pd-panel')].map((el) => el.getAttribute('data-testid'));
    expect(panels()).toEqual(['perps-account', 'perps-markets', 'perps-chart', 'perps-blotter', 'perps-ticket', 'perps-orders']);
    press(host.querySelector('[data-testid="perps-layout-chart-focus"] .tab-main'));
    expect(shownTab()).toBe('Chart focus');
    expect(panels()).toEqual(['perps-chart', 'perps-blotter', 'perps-ticket']);
    key({ key: 'ArrowRight', code: 'ArrowRight', altKey: true });
    expect(shownTab()).toBe('Two charts');
    expect(panels()).toEqual(['perps-chart', 'perps-chart-2', 'perps-blotter', 'perps-ticket']);
    // The second chart is in its own group, on another market; the first is on the desk's.
    expect(panelMarket('perps-chart')).toBe('BTC-PERP');
    expect(panelMarket('perps-chart-2')).toBe('ETH-PERP');
    expect(host.querySelector('[data-testid="perps-chart-2"] .color-chip')?.getAttribute('aria-label')).toBe('Link group 2, on ETH-PERP');
    // Each chart has its own alert control, for the market it shows.
    const alertOf = (testId: string) => {
      const menu = host.querySelector<HTMLButtonElement>(`[data-testid="${testId}"] button[aria-label="Panel menu"]`)!;
      act(() => menu.click());
      const words = host.querySelector(`[data-testid="${testId}"] [data-testid="${testId}-alert"]`)?.textContent;
      act(() => menu.click());
      return words;
    };
    expect(alertOf('perps-chart')).toBe('Add a price alert on BTC-PERP');
    expect(alertOf('perps-chart-2')).toBe('Add a price alert on ETH-PERP');
    expect(host.querySelector('[data-testid="perps-ticket"] .color-chip')?.getAttribute('aria-label')).toBe('Link group 1, on BTC-PERP');
    key({ key: 'ArrowRight', code: 'ArrowRight', altKey: true });
    expect(shownTab()).toBe('Scanner');
    expect(panels()).toEqual(['perps-asset', 'perps-scanner', 'perps-chart', 'perps-ticket']);
    key({ key: 'ArrowRight', code: 'ArrowRight', altKey: true });
    expect(shownTab()).toBe('P&L');
    expect(panels()).toEqual(['perps-pnl', 'perps-closed-trades', 'perps-blotter', 'perps-ticket']);
    // The account's panels follow no market: nothing to search or link in them.
    for (const id of ['perps-pnl', 'perps-closed-trades'])
      expect(host.querySelectorAll(`[data-testid="${id}"] :is(.color-chip, .pd-panel-search)`), id).toHaveLength(0);
    key({ key: 'ArrowRight', code: 'ArrowRight', altKey: true });
    expect(shownTab()).toBe('Options');
    expect(panels()).toEqual([
      'perps-account',
      'perps-markets',
      'perps-chart',
      'perps-option-chain',
      'perps-orders',
      'perps-blotter',
      'perps-ticket',
    ]);
    key({ key: 'ArrowRight', code: 'ArrowRight', altKey: true });
    expect(shownTab()).toBe('Trade');
    key({ key: '¡', code: 'Digit3', altKey: true });
    expect(shownTab()).toBe('Two charts');
    key({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true });
    expect(shownTab()).toBe('Chart focus');
    // Not while typing in a field.
    const field = host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')!;
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', altKey: true, bubbles: true })));
    expect(shownTab()).toBe('Chart focus');
    // Synchronous: it draws all six layouts in turn and cannot hang, so its time is CPU alone. On a runner
    // that is also running several other packages' suites it passed 5 s, so it gets its own limit.
  }, 20_000);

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
    // Opened by a click, focus stays on +: Escape there closes it and + keeps focus.
    act(() => add.focus());
    press(add);
    expect(host.querySelector('[data-testid="perps-presets"]')).not.toBeNull();
    act(() => add.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })));
    expect(host.querySelector('[data-testid="perps-presets"]')).toBeNull();
    expect(add.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(add);
    // Opened by Alt+N with focus on the page: Escape closes it.
    act(() => add.blur());
    key({ key: 'ñ', code: 'KeyN', altKey: true });
    expect(host.querySelector('[data-testid="perps-presets"]')).not.toBeNull();
    act(() => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })));
    expect(host.querySelector('[data-testid="perps-presets"]')).toBeNull();
    // Focus inside the popover: Escape closes it and puts focus back on +.
    press(add);
    const scratch = host.querySelector<HTMLButtonElement>('[data-testid="perps-preset-scratch"]')!;
    act(() => scratch.focus());
    act(() => scratch.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true })));
    expect(host.querySelector('[data-testid="perps-presets"]')).toBeNull();
    expect(document.activeElement).toBe(add);
  });

  it('+ opens the new-layout popover: from scratch or one of the presets; a layout is renamed and deleted; all of it kept on the device', () => {
    render(perps());
    press(host.querySelector('[data-testid="perps-layout-add"]'));
    const popover = host.querySelector('[data-testid="perps-presets"]')!;
    expect(popover.getAttribute('role')).toBe('dialog');
    expect(popover.closest('[data-palette="lime-a"]')).not.toBeNull();
    expect([...popover.querySelectorAll('.lo-preset-title')].map((el) => el.textContent)).toEqual([
      'Start from scratch',
      'Trade',
      'Chart focus',
      'Two charts',
      'Scanner',
      'P&L',
      'Options',
    ]);
    // Each card draws its layout's own panels from its grid.
    expect(popover.querySelectorAll('[data-testid="perps-preset-two-charts"] .pd-preset-art > span[data-type="chart"]')).toHaveLength(2);
    press(popover.querySelector('[data-testid="perps-preset-two-charts"]'));
    expect(host.querySelector('[data-testid="perps-presets"]')).toBeNull();
    expect(tabs()).toEqual(['Trade', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options', 'Two charts 2']);
    expect(shownTab()).toBe('Two charts 2');
    expect(host.querySelector('[data-testid="perps-chart-2"]')).not.toBeNull();
    // Alt+N opens it too; from scratch: only the positions and orders.
    key({ key: 'ñ', code: 'KeyN', altKey: true });
    press(host.querySelector('[data-testid="perps-preset-scratch"]'));
    expect(shownTab()).toBe('New layout');
    expect([...host.querySelectorAll('[data-testid="perps-frame"] section.pd-panel')].map((el) => el.getAttribute('data-testid'))).toEqual([
      'perps-blotter',
    ]);
    // Rename: another layout's name is refused and nothing changes; a free one is taken.
    pick(host.querySelector('[data-testid="perps-layout-layout-8"] button[aria-haspopup="menu"]'), 'perps-rename-layout-8');
    const dialog = host.querySelector<HTMLElement>('[data-testid="perps-rename"]')!;
    expect(dialog.closest('[data-palette="lime-a"]')).not.toBeNull();
    const input = dialog.querySelector<HTMLInputElement>('input')!;
    typeInto(input, 'two CHARTS');
    act(() => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(dialog.textContent).toContain('Another layout has this name.');
    expect(tabs()).toContain('New layout');
    typeInto(input, '  Scalp ');
    act(() => dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    expect(host.querySelector('[data-testid="perps-rename"]')).toBeNull();
    expect(tabs()).toEqual(['Trade', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options', 'Two charts 2', 'Scalp']);
    // Delete, after saying so: the layout goes and the one before it is shown.
    pick(host.querySelector('[data-testid="perps-layout-layout-8"] button[aria-haspopup="menu"]'), 'perps-delete-layout-8');
    expect(host.querySelector('[role="alertdialog"]')?.textContent).toContain('Delete Scalp?');
    press(host.querySelector('[data-testid="perps-delete-confirm"]'));
    expect(tabs()).toEqual(['Trade', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options', 'Two charts 2']);
    expect(shownTab()).toBe('Two charts 2');
    // Kept on the device: a reload opens the same layouts on the same one.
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

  it('a border moves a grid step and is kept; a double click puts it back where the preset has it', () => {
    render(perps());
    const frame = () => host.querySelector<HTMLElement>('[data-testid="perps-frame"]')!;
    expect(frame().style.gridTemplateColumns).toMatch(/^18fr .* 6fr$/);
    const ticketBorder = host.querySelector<HTMLElement>('[aria-label="Resize the order column"]')!;
    act(() => ticketBorder.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })));
    expect(frame().style.gridTemplateColumns).toMatch(/^17fr .* 7fr$/);
    act(() => root!.unmount());
    setRoot(null);
    render(perps());
    expect(frame().style.gridTemplateColumns).toMatch(/^17fr .* 7fr$/);
    act(() => host.querySelector('[aria-label="Resize the order column"]')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(frame().style.gridTemplateColumns).toMatch(/^18fr .* 6fr$/);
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
    // The second chart, in group 2: SOL there changes nothing else.
    const second = host.querySelector<HTMLInputElement>('[data-testid="perps-chart-2"] .pd-panel-search input')!;
    act(() => second.dispatchEvent(new FocusEvent('focus')));
    typeInto(second, 'sol');
    act(() => second.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(panelMarket('perps-chart-2')).toBe('SOL-PERP');
    expect(panelMarket('perps-chart')).toBe('BTC-PERP');
    expect(panelMarket('perps-ticket')).toBe('BTC-PERP');
    expect(new URLSearchParams(location.search).get('symbol')).toBe('BTC-PERP');
    expect(ticketNode()).toBe(before);
    // The ticket's panels join group 2: the order follows SOL; the ticket is drawn afresh and reads SOL's best prices.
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
    // A chart in group 1, now alone, changes only itself.
    const first = host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')!;
    act(() => first.dispatchEvent(new FocusEvent('focus')));
    typeInto(first, 'eth');
    act(() => first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    expect(panelMarket('perps-chart')).toBe('ETH-PERP');
    expect(panelMarket('perps-ticket')).toBe('SOL-PERP');
  });

  it('a market picked in the scanner moves its whole link group: the chart, the ticket and the address (#12705)', () => {
    history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP');
    render(perps());
    press(host.querySelector('[data-testid="perps-layout-scanner"] .tab-main'));
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket')]).toEqual(['BTC-PERP', 'BTC-PERP']);
    press([...host.querySelectorAll('[data-testid="perps-scan"] button')].find((b) => b.textContent === 'Top gainers'));
    press(host.querySelector('[data-testid="perps-scan"] button[aria-label^="ETH-PERP"]'));
    expect([panelMarket('perps-asset'), panelMarket('perps-chart'), panelMarket('perps-ticket')]).toEqual([
      'ETH-PERP',
      'ETH-PERP',
      'ETH-PERP',
    ]);
    expect(new URLSearchParams(location.search).get('symbol')).toBe('ETH-PERP');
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
    // Trade 2 from the Trade template, on ETH-PERP.
    press(host.querySelector('[data-testid="perps-layout-add"]'));
    press(host.querySelector('[data-testid="perps-preset-trade"]'));
    expect(shownTab()).toBe('Trade 2');
    chooseOnChart('eth');
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['ETH-PERP', 'ETH-PERP', 'ETH-PERP']);
    // Trade, on SOL-PERP.
    press(host.querySelector('[data-testid="perps-layout-trade"] .tab-main'));
    chooseOnChart('sol');
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['SOL-PERP', 'SOL-PERP', 'SOL-PERP']);
    // Back to Trade 2: its ETH-PERP comes back on the chart, the ticket and the address.
    press(host.querySelector('[data-testid="perps-layout-layout-7"] .tab-main'));
    expect(shownTab()).toBe('Trade 2');
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['ETH-PERP', 'ETH-PERP', 'ETH-PERP']);
    // A market chosen in Markets is kept on the layout too: Trade 2 on BTC-PERP, then away and back by key.
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="venue-contract-list"] button[aria-label^="BTC-PERP "]')!.click());
    expect(symbol()).toBe('BTC-PERP');
    key({ key: '¡', code: 'Digit1', altKey: true });
    expect(shownTab()).toBe('Trade');
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['SOL-PERP', 'SOL-PERP', 'SOL-PERP']);
    key({ key: '¡', code: 'Digit7', altKey: true });
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['BTC-PERP', 'BTC-PERP', 'BTC-PERP']);
    // A reload on Trade 2 opens it on its own market.
    act(() => root!.unmount());
    setRoot(null);
    render(atAddress());
    expect(shownTab()).toBe('Trade 2');
    expect([panelMarket('perps-chart'), panelMarket('perps-ticket'), symbol()]).toEqual(['BTC-PERP', 'BTC-PERP', 'BTC-PERP']);
  }, 16_000);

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
