// @vitest-environment happy-dom
import { host, render, perps, press, key } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';

// ---- The layouts' presets: each tab draws its own panels, and Alt with an arrow or a number switches ----------

const tabs = () => [...host.querySelectorAll<HTMLElement>('[data-testid="perps-layouts"] .tab-main')].map((b) => b.textContent);

const shownTab = () => host.querySelector('[data-testid="perps-layouts"] [aria-current="true"]')?.textContent;

const panelMarket = (testId: string) => host.querySelector<HTMLInputElement>(`[data-testid="${testId}"] .pd-panel-search input`)?.value;

describe("/trade/perps's layout presets", () => {
  // One test per preset, so each draws at most two presets within vitest's default limit; each preset after Chart
  // focus is reached by Alt with the right arrow from the one before it, so every step of the round is checked.
  const panels = () =>
    [...host.querySelectorAll('[data-testid="perps-frame"] section.pd-panel')].map((el) => el.getAttribute('data-testid'));
  const altRight = () => key({ key: 'ArrowRight', code: 'ArrowRight', altKey: true });
  const altDigit = (n: number) => key({ key: '¡', code: `Digit${n}`, altKey: true });

  it('shows the presets as layout tabs, opening on Trade with its own panels', () => {
    render(perps());
    expect(tabs()).toEqual(['Trade', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options']);
    expect(shownTab()).toBe('Trade');
    expect(panels()).toEqual(['perps-account', 'perps-markets', 'perps-chart', 'perps-blotter', 'perps-ticket', 'perps-orders']);
  });

  it('the Chart focus tab draws its own panels', () => {
    render(perps());
    press(host.querySelector('[data-testid="perps-layout-chart-focus"] .tab-main'));
    expect(shownTab()).toBe('Chart focus');
    expect(panels()).toEqual(['perps-chart', 'perps-blotter', 'perps-ticket']);
  });

  it('Alt with the right arrow goes from Chart focus to Two charts: two charts in their own link groups, each with its own alert', () => {
    render(perps());
    press(host.querySelector('[data-testid="perps-layout-chart-focus"] .tab-main'));
    expect(shownTab()).toBe('Chart focus');
    altRight();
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
  });

  it('Alt with the right arrow goes from Two charts to Scanner, which draws its own panels', () => {
    render(perps());
    altDigit(3);
    expect(shownTab()).toBe('Two charts');
    altRight();
    expect(shownTab()).toBe('Scanner');
    expect(panels()).toEqual(['perps-asset', 'perps-scanner', 'perps-chart', 'perps-ticket']);
  });

  it('Alt with the right arrow goes from Scanner to P&L, whose account panels follow no market', () => {
    render(perps());
    altDigit(4);
    expect(shownTab()).toBe('Scanner');
    altRight();
    expect(shownTab()).toBe('P&L');
    expect(panels()).toEqual(['perps-pnl', 'perps-closed-trades', 'perps-blotter', 'perps-ticket']);
    // The account's panels follow no market: nothing to search or link in them.
    for (const id of ['perps-pnl', 'perps-closed-trades'])
      expect(host.querySelectorAll(`[data-testid="${id}"] :is(.color-chip, .pd-panel-search)`), id).toHaveLength(0);
  });

  it('Alt with the right arrow goes from P&L to Options, which draws its own panels, and from Options round to Trade', () => {
    render(perps());
    altDigit(5);
    expect(shownTab()).toBe('P&L');
    altRight();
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
    altRight();
    expect(shownTab()).toBe('Trade');
  });

  it('Alt with a number or the left arrow switches the layout, but not while typing in a field', () => {
    render(perps());
    altDigit(3);
    expect(shownTab()).toBe('Two charts');
    key({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true });
    expect(shownTab()).toBe('Chart focus');
    // Not while typing in a field.
    const field = host.querySelector<HTMLInputElement>('[data-testid="perps-chart"] .pd-panel-search input')!;
    act(() => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', altKey: true, bubbles: true })));
    expect(shownTab()).toBe('Chart focus');
  });
});
