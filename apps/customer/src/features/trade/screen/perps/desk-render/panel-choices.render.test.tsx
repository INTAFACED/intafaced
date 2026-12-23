// @vitest-environment happy-dom
import { mockState, host, root, render, press, setRoot } from '../testing/desk-render.test-util';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useSession } from '../../../../session';
import PerpsScreen from '..';
import { testChain } from '../../options/fixtures';

const { api } = useSession();
afterEach(() => void Reflect.deleteProperty(api, 'call'));

describe("/trade/perps's scanner and options chain keep their choices in their own panel's layout settings (#13027)", () => {
  const scan = () => host.querySelector<HTMLElement>('[data-testid="perps-scan"]')!;
  const scanKey = (name: string) => [...scan().querySelectorAll('button')].find((b) => b.textContent === name);
  const started = () =>
    ['Biggest gainers', 'Biggest losers', 'Top volume', 'Top funding'].filter(
      (name) => scanKey(name)?.getAttribute('aria-pressed') === 'true',
    );
  const tab = (id: string) => press(host.querySelector(`[data-testid="perps-layout-${id}"] .tab-main`));
  const pair = (label: string) =>
    host.querySelector(`[role="radiogroup"][aria-label="${label}"] .pdo-switch:has(> input:checked)`)?.textContent;
  const expiry = () => host.querySelector<HTMLSelectElement>('.lo-chain-controls select')!;

  it('a scan and its order, and the chain view, call or put, expiry and strike order, come back after a tab switch and a reload; each panel its own', () => {
    // The scanner reads every market's day of prices, which this test never answers.
    Object.assign(api, { call: () => new Promise(() => undefined) });
    mockState.options = { markets: testChain, quotes: new Map() };
    history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP');
    const atAddress = () => <PerpsScreen path={location.pathname} search={location.search} params={{}} />;
    render(atAddress());
    tab('scanner');
    press(scanKey('Biggest gainers'));
    expect(started()).toEqual(['Biggest gainers']);
    tab('trade');
    press(host.querySelector('[data-testid="perps-panel-add"]'));
    press(host.querySelector('[data-testid="perps-gallery-scanner"]'));
    expect(started()).toEqual([]);
    press(scanKey('Top volume'));
    expect(started()).toEqual(['Top volume']);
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
    press([...host.querySelectorAll('.chain-tab')].find((b) => b.textContent === 'Orders'));
    act(() => root!.unmount());
    setRoot(null);
    render(atAddress());
    expect(host.querySelector('.chain-tab:has(> input:checked)')?.textContent).toBe('Orders');
    press([...host.querySelectorAll('.chain-tab')].find((b) => b.textContent === 'Chain'));
    each();
  }, 16_000);
});
