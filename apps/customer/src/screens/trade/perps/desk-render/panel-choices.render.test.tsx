// @vitest-environment happy-dom
import { mockState, host, root, render, press, setRoot } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import PerpsScreen from '..';
import { testChain } from '../../options/fixtures';

describe("/trade/perps's scanner and options chain keep their choices in their own panel's layout settings (#13027)", () => {
  const scan = () => host.querySelector<HTMLElement>('[data-testid="perps-scan"]')!;
  const scanKey = (name: string) => [...scan().querySelectorAll('button')].find((b) => b.textContent === name);
  const started = () =>
    ['Biggest gainers', 'Biggest losers', 'Top volume', 'Top funding'].filter(
      (name) => scanKey(name)?.getAttribute('aria-pressed') === 'true',
    );
  const tab = (id: string) => press(host.querySelector(`[data-testid="perps-layout-${id}"] .tab-main`));
  const pair = (label: string) =>
    [...host.querySelectorAll(`[role="group"][aria-label="${label}"] button`)].find((b) => b.getAttribute('aria-pressed') === 'true')
      ?.textContent;
  const expiry = () => host.querySelector<HTMLSelectElement>('.lo-chain-controls select')!;

  it('a scan and its order, and the chain view, call or put, expiry and strike order, come back after a tab switch and a reload; each panel its own', () => {
    mockState.options = { markets: testChain, quotes: new Map() };
    history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP');
    const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
    render(atAddress());
    // The Scanner layout's scanner on the biggest gain.
    tab('scanner');
    press(scanKey('Biggest gainers'));
    expect(started()).toEqual(['Biggest gainers']);
    // A second scanner, added to the Trade layout, on the highest volume.
    tab('trade');
    press(host.querySelector('[data-testid="perps-panel-add"]'));
    press(host.querySelector('[data-testid="perps-gallery-scanner"]'));
    expect(started()).toEqual([]);
    press(scanKey('Top volume'));
    expect(started()).toEqual(['Top volume']);
    // The Options layout's chain on puts, the March expiry, strikes rising.
    tab('options');
    press([...host.querySelectorAll('.lo-chain-seg-btn')].find((b) => b.textContent === 'Put'));
    act(() => {
      expiry().value = '2027-03-26';
      expiry().dispatchEvent(new Event('change', { bubbles: true }));
    });
    press(host.querySelector('[aria-label="Sort by strike"]'));
    const chain = () => [pair('Call or put'), expiry().value, host.querySelector('.pdo-sort')?.hasAttribute('data-falling')];
    expect(chain()).toEqual(['Put', '2027-03-26', false]);

    const each = () => {
      tab('scanner');
      expect(started()).toEqual(['Biggest gainers']);
      tab('trade');
      expect(started()).toEqual(['Top volume']);
      tab('options');
      expect(chain()).toEqual(['Put', '2027-03-26', false]);
    };
    each();
    // The chain's Orders view is kept too, and comes back on the Chain view as it was left.
    press([...host.querySelectorAll('.chain-tab')].find((b) => b.textContent === 'Orders'));
    act(() => root!.unmount());
    setRoot(null);
    render(atAddress());
    expect(host.querySelector('.chain-tab[aria-pressed="true"]')?.textContent).toBe('Orders');
    press([...host.querySelectorAll('.chain-tab')].find((b) => b.textContent === 'Chain'));
    each();
  }, 16_000);
});
