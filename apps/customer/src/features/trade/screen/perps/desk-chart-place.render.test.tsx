// @vitest-environment happy-dom
import { host, root, render, perps, pick, press, setRoot } from './testing/desk-render.test-util';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import PerpsScreen from './';

const CHART_FOCUS = '/trade/futures?symbol=ETH-PERP&open=chart';

describe('?open=chart opens the Chart focus layout on the market (#13043)', () => {
  const shown = () =>
    [...host.querySelectorAll('[data-testid="perps-layouts"] .tab-main')].find((el) => el.getAttribute('aria-current') === 'true')
      ?.textContent;
  const panels = () =>
    [...host.querySelectorAll('[data-testid="perps-frame"] section.pd-panel')].map((el) => el.getAttribute('data-testid'));
  const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
  const unmount = () => {
    const mounted = root;
    setRoot(null);
    act(() => mounted?.unmount());
  };
  afterEach(() => history.replaceState(null, '', '/'));

  it('opens on the Trade layout without it, and on Chart focus with it', () => {
    render(perps());
    expect(shown()).toBe('Trade');
    unmount();
    history.replaceState(null, '', CHART_FOCUS);
    render(atAddress());
    expect(shown()).toBe('Chart focus');
    expect(panels()).toEqual(['perps-chart', 'perps-blotter', 'perps-ticket']);
    expect(new URLSearchParams(location.search).get('layout')).not.toBeNull();
    expect(host.querySelector('[data-testid="perps-chart"] [aria-label="Link group 1, on ETH-PERP"]')).not.toBeNull();
  });

  it("opens its chart at the interval the address names, as /charts/:symbol?interval= did; none named, the chart's own", () => {
    const interval = () => host.querySelector('[data-testid="perps-chart"] [data-testid="perps-chart-interval"]')?.textContent ?? '';
    history.replaceState(null, '', CHART_FOCUS);
    render(atAddress());
    expect(shown()).toBe('Chart focus');
    expect(interval()).toContain('5m');
    unmount();
    history.replaceState(null, '', `${CHART_FOCUS}&interval=1m`);
    render(atAddress());
    expect(shown()).toBe('Chart focus');
    expect(interval()).toContain('1m');
    expect(interval()).not.toContain('5m');
    expect(host.querySelector('[data-testid="perps-chart"] [aria-label="Link group 1, on ETH-PERP"]')).not.toBeNull();
  });

  it('refuses by name an interval the feed does not offer, and the chart stays at its own (J-charts-desk-01 #8)', () => {
    const chart = () => host.querySelector('[data-testid="perps-chart"]');
    const note = () => chart()?.querySelector('[data-code="trade.datafeed.interval_unsupported"]');
    history.replaceState(null, '', `${CHART_FOCUS}&interval=25h`);
    render(atAddress());
    expect(shown()).toBe('Chart focus');
    expect(chart()?.querySelector('[data-testid="perps-chart-interval"]')?.textContent).toContain('5m');
    expect(note()?.getAttribute('role')).toBe('status');
    expect(note()?.textContent).toBe('This chart doesn’t offer the 25h interval Pick one of the intervals above. The chart stays at 5m.');
    unmount();
    for (const path of [`${CHART_FOCUS}&interval=1h`, CHART_FOCUS]) {
      history.replaceState(null, '', path);
      render(atAddress());
      expect(shown(), path).toBe('Chart focus');
      expect(note(), path).toBeNull();
      unmount();
    }
  });

  it('makes a Chart focus layout from the preset when the person deleted theirs', () => {
    render(perps());
    const tabs = () => [...host.querySelectorAll('[data-testid="perps-layouts"] .tab-main')].map((el) => el.textContent);
    const focus = host.querySelector('[data-testid^="perps-layout-chart-focus"]')!;
    const id = focus.getAttribute('data-testid')!.replace('perps-layout-', '');
    pick(focus.querySelector('button[aria-haspopup]'), `perps-delete-${id}`);
    press(document.querySelector('[data-testid="perps-delete-confirm"]'));
    expect(tabs()).not.toContain('Chart focus');
    unmount();
    history.replaceState(null, '', CHART_FOCUS);
    render(atAddress());
    expect(tabs().filter((name) => name === 'Chart focus')).toHaveLength(1);
    expect(shown()).toBe('Chart focus');
    expect(panels()).toEqual(['perps-chart', 'perps-blotter', 'perps-ticket']);
    expect(host.querySelector('[data-testid="perps-chart"] [aria-label="Link group 1, on ETH-PERP"]')).not.toBeNull();
  });
});
