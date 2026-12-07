// @vitest-environment happy-dom
import { mockState, host, render, perps, press } from '../testing/desk-render.test-util';
import { describe, expect, it } from 'vitest';
import { testChain } from '../../options/fixtures';

describe("/trade/perps, the option contract picked in the Options layout's chain", () => {
  const CONTRACT = 'TEST-BTC-25DEC26-60000-C';

  const open = (quotes: Map<string, unknown> = new Map()) => {
    mockState.options = { markets: testChain, quotes };
    render(perps());
    press(host.querySelector('[data-testid="perps-layout-options"] .tab-main'));
    press(host.querySelector(`[data-symbol="${CONTRACT}"] .chain-strike`));
    press(host.querySelector('[aria-label="Close the option ticket"]'));
  };

  const chart = () => host.querySelector<HTMLElement>('[data-testid="perps-contract-chart"]');

  const button = (name: string) => [...(chart()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === name);

  const typed = () =>
    [...host.querySelectorAll<HTMLInputElement>('[data-testid="perps-option-ticket"] .lo-input')].map((input) => input.value);

  it("Buy to open and Sell to open bring the ticket up on that side at its price; Back returns the market's chart", () => {
    mockState.contractCandles = { [CONTRACT]: [] };
    open(new Map([[CONTRACT, { bid: '1830', ask: '1890', test: true }]]));
    press(button('Sell to open'));
    expect(host.querySelector('[data-testid="perps-option-ticket"] h2')?.textContent).toBe('Sell to open');
    expect(typed()).toEqual(['1', '1830']);
    press(host.querySelector('[aria-label="Close the option ticket"]'));
    press(button('Buy to open'));
    expect(typed()).toEqual(['1', '1890']);
    press(host.querySelector('[aria-label="Close the option ticket"]'));
    press(button('Back to the market chart'));
    expect(chart()).toBeNull();
    expect(host.querySelector('[data-testid="perps-chart"]')).not.toBeNull();
  });
});
