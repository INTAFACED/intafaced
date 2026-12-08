// @vitest-environment happy-dom
import { host, render, perps, key, pick, press } from '../testing/desk-render.test-util';
import { describe, expect, it } from 'vitest';

// Issue 13043 (J-charts-desk-08 #3 moving onto the desk): "Turns on sync for symbol, interval, crosshair and date range, in
// one group → The synced charts follow; unsynced ones do not". In Two charts the second chart joins the first one's link
// group. Before Sync interval is on, an interval picked on the first chart stays there; with it switched on from the first
// chart's menu, the second chart's switch is on too and the second chart takes the first one's interval.

/** The interval a chart shows, as its interval key names it. */
const intervalOf = (testId: string) =>
  host.querySelector(`[data-testid="${testId}"] [data-testid="perps-chart-interval"]`)?.getAttribute('aria-label') ?? '';
const menuOf = (testId: string) => host.querySelector(`[data-testid="${testId}"] button[aria-label="Panel menu"]`);
const intervalKey = (testId: string) => host.querySelector(`[data-testid="${testId}"] [data-testid="perps-chart-interval"]`);

describe("/trade/perps's charts in one link group", () => {
  it('follow each other’s interval once Sync interval is on, and not before', () => {
    history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP');
    render(perps());
    key({ key: '¡', code: 'Digit3', altKey: true });
    expect(host.querySelector('[data-testid="perps-chart-2"]')).not.toBeNull();
    // The second chart joins the first one's group (group 1).
    pick(menuOf('perps-chart-2'), 'perps-chart-2-link-green');
    expect(host.querySelector('[data-testid="perps-chart-2"] .color-chip')?.getAttribute('aria-label')).toMatch(/^Link group 1, /);

    // Not synced: the interval stays on the chart it was picked on.
    const second = intervalOf('perps-chart-2');
    pick(intervalKey('perps-chart'), 'perps-chart-interval-1h');
    expect(intervalOf('perps-chart')).toMatch(/\b1h\b/);
    expect(intervalOf('perps-chart-2')).toBe(second);

    // Synced from the first chart's menu: both charts' switches on, and the second takes the next interval picked.
    press(menuOf('perps-chart'));
    const sync = () => document.querySelector('[data-testid="perps-chart-sync-interval"]');
    expect(sync(), "the chart's menu offers Sync interval").not.toBeNull();
    press(sync());
    expect(sync()?.getAttribute('aria-checked')).toBe('true');
    pick(intervalKey('perps-chart'), 'perps-chart-interval-4h');
    expect(intervalOf('perps-chart')).toMatch(/\b4h\b/);
    expect(intervalOf('perps-chart-2')).toMatch(/\b4h\b/);
  });
});
