// @vitest-environment happy-dom
import { host, render, perps, press, key } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';

// ---- The layouts' presets: each tab draws its own panels, and Alt with an arrow or a number switches ----------

const shownTab = () => host.querySelector('[data-testid="perps-layouts"] [aria-current="true"]')?.textContent;

const panelMarket = (testId: string) => host.querySelector<HTMLInputElement>(`[data-testid="${testId}"] .pd-panel-search input`)?.value;

describe("/trade/perps's layout presets", () => {
  // One test per preset, so each draws at most two presets within vitest's default limit; each preset after Chart
  // focus is reached by Alt with the right arrow from the one before it, so every step of the round is checked.
  const panels = () =>
    [...host.querySelectorAll('[data-testid="perps-frame"] section.pd-panel')].map((el) => el.getAttribute('data-testid'));
  const altRight = () => key({ key: 'ArrowRight', code: 'ArrowRight', altKey: true });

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
});
