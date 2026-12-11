// @vitest-environment happy-dom
import { host, root, render, press, key } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import PerpsScreen from '..';
import { LAYOUTS_KEY } from '../layouts-book';

// ---- Each layout's own address (?layout=): switched by tab or key, followed by Back, Forward, a link and a reload ----

const shownTab = () => host.querySelector('[data-testid="perps-layouts"] [aria-current="true"]')?.textContent;

const kept = () => JSON.parse(localStorage.getItem(LAYOUTS_KEY) ?? 'null') as { layouts: { id: string; name: string }[]; active: string };

describe("/trade/perps's layout address", () => {
  it('each layout has its own address: a tab and Alt+→ change it, Back and Forward follow it, a link opens it, one not held opens the usual layout with a note (#13286)', () => {
    history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP');
    const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
    const layout = () => new URLSearchParams(location.search).get('layout');
    const historyTo = (path: string) =>
      act(() => {
        history.replaceState(null, '', path);
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    render(atAddress());
    expect(shownTab()).toBe('Trade');
    expect(layout()).toBeNull();
    press(host.querySelector('[data-testid="perps-layout-chart-focus"] .tab-main'));
    expect(shownTab()).toBe('Chart focus');
    expect(layout()).toBe('chart-focus');
    expect(new URLSearchParams(location.search).get('symbol')).toBe('BTC-PERP');
    key({ key: 'ArrowRight', code: 'ArrowRight', altKey: true });
    expect(shownTab()).toBe('Two charts');
    expect(layout()).toBe('two-charts');
    // Back and Forward: the address alone moves the desk between the layouts it named.
    historyTo('/trade/perps?symbol=BTC-PERP&layout=chart-focus');
    expect(shownTab()).toBe('Chart focus');
    historyTo('/trade/perps?symbol=BTC-PERP&layout=trade');
    expect(shownTab()).toBe('Trade');
    historyTo('/trade/perps?symbol=BTC-PERP&layout=two-charts');
    expect(shownTab()).toBe('Two charts');
    // A link to a layout opens it; one the person doesn't have opens the usual layout and says so.
    for (const [address, tab, note] of [
      ['/trade/perps?layout=scanner', 'Scanner', false],
      ['/trade/perps?layout=someone-elses', 'Scanner', true],
    ] as const) {
      act(() => root!.unmount());
      history.replaceState(null, '', address);
      render(atAddress());
      expect(shownTab()).toBe(tab);
      expect(host.querySelector('[data-testid="perps-layout-lost"]') !== null).toBe(note);
      expect(layout()).toBe('scanner');
    }
  });

  it("the Orders place shows its layout and names it in an address that names a layout, so the address doesn't take the desk back (#13286)", () => {
    const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
    const layout = () => new URLSearchParams(location.search).get('layout');
    history.replaceState(null, '', '/trade/orders?layout=two-charts');
    render(atAddress());
    expect(shownTab()).toBe('Orders');
    expect(host.querySelector('[data-testid="perps-layout-lost"]')).toBeNull();
    const orders = kept().active;
    expect(orders).not.toBe('two-charts');
    expect(layout()).toBe(orders);
    // With no layout in the address, the Orders place leaves the address as it is.
    act(() => root!.unmount());
    history.replaceState(null, '', '/trade/orders');
    render(atAddress());
    expect(shownTab()).toBe('Orders');
    expect(layout()).toBeNull();
  });
});
