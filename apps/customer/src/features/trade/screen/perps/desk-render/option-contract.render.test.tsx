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

  const quoteLine = () => host.querySelector('[data-testid="perps-contract-quote"]')?.textContent;

  const button = (name: string) => [...(chart()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === name);

  const typed = () =>
    [...host.querySelectorAll<HTMLInputElement>('[data-testid="perps-option-ticket"] .lo-input')].map((input) => input.value);

  it("turns the chart into the contract's own, drawn from its own hourly trades, with the last candle's figures", () => {
    mockState.contractCandles = {
      [CONTRACT]: [
        [1_797_000_000_000, '1800', '1900', '1790', '1850', '2'],
        [1_797_003_600_000, '1850', '1880', '1700', '1720', '1'],
      ],
    };
    open();
    expect(chart()?.querySelector('h2')?.textContent).toContain('60,000');
    expect(mockState.resources).toContain(`contract-candles:${CONTRACT}:1h`);
    expect(chart()!.querySelectorAll('[data-testid="perps-contract-candle"]')).toHaveLength(2);
    expect(chart()!.querySelectorAll('[data-rising="false"]')).toHaveLength(1);
    expect(quoteLine()).toBe('O 1,850 TEST H 1,880 TEST L 1,700 TEST C 1,720 TEST Bid — · Ask —');
  });

  it('with no trade it draws nothing and says so, naming the quote when there is one', () => {
    mockState.contractCandles = { [CONTRACT]: [] };
    open(new Map([[CONTRACT, { bid: '1830', ask: '1890', test: true }]]));
    // No candles drawn: the only marks are icons (the foot picker's ⇕).
    expect(chart()?.querySelector('svg:not(.icon)')).toBeNull();
    expect(chart()?.textContent).toContain('No trade on this contract, so there is no price history to draw.');
    expect(quoteLine()).toBe('Bid 1,830 TEST · Ask 1,890 TEST');
  });

  it("Buy to open and Sell to open bring the ticket up on that side at its price; Underlying in the foot's picker returns the market's chart", () => {
    mockState.contractCandles = { [CONTRACT]: [] };
    open(new Map([[CONTRACT, { bid: '1830', ask: '1890', test: true }]]));
    press(button('Sell to open'));
    expect(host.querySelector('[data-testid="perps-option-ticket"] h2')?.textContent).toBe('Sell to open');
    expect(typed()).toEqual(['1', '1830']);
    press(host.querySelector('[aria-label="Close the option ticket"]'));
    press(button('Buy to open'));
    expect(typed()).toEqual(['1', '1890']);
    press(host.querySelector('[aria-label="Close the option ticket"]'));
    pickChartOf('underlying');
    expect(chart()).toBeNull();
    expect(host.querySelector('[data-testid="perps-chart"]')).not.toBeNull();
  });

  const pickChartOf = (id: 'option' | 'underlying') => {
    press(host.querySelector('[data-testid="perps-chart-of-menu"]'));
    press(document.querySelector(`[data-testid="perps-chart-of-${id}"]`));
  };
  const chartOfWord = () => host.querySelector('[data-testid="perps-chart-of-menu"]')?.textContent;

  it("J-12921 the chart foot carries S02's Option ⇕ picker: Underlying on the market's chart, Option on the contract's, and back", () => {
    mockState.contractCandles = { [CONTRACT]: [] };
    mockState.options = { markets: testChain, quotes: new Map() };
    render(perps());
    press(host.querySelector('[data-testid="perps-layout-options"] .tab-main'));
    // No contract picked: the market's chart says Underlying, and Option is refused with why.
    expect(chart()).toBeNull();
    expect(chartOfWord()).toBe('Underlying');
    press(host.querySelector('[data-testid="perps-chart-of-menu"]'));
    const option = document.querySelector('[data-testid="perps-chart-of-option"]');
    expect(option?.getAttribute('aria-disabled') ?? (option as HTMLButtonElement | null)?.disabled.toString()).toBe('true');
    expect(document.body.textContent).toContain('Pick a contract in the chain to chart it.');
    press(option);
    expect(chart()).toBeNull();
    // A contract picked: the panel draws it, and its own foot says Option.
    press(host.querySelector(`[data-symbol="${CONTRACT}"] .chain-strike`));
    press(host.querySelector('[aria-label="Close the option ticket"]'));
    expect(chart()).not.toBeNull();
    expect(chartOfWord()).toBe('Option');
    // Underlying turns it back to the market's chart, the contract still picked; Option draws the contract again.
    pickChartOf('underlying');
    expect(chart()).toBeNull();
    expect(chartOfWord()).toBe('Underlying');
    pickChartOf('option');
    expect(chart()?.querySelector('h2')?.textContent).toContain('60,000');
  });

  it('J-12921 a layout with no options chain draws no Option ⇕ picker', () => {
    mockState.options = { markets: testChain, quotes: new Map() };
    render(perps());
    expect(host.querySelector('[data-testid="perps-chart"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="perps-chart-of"]')).toBeNull();
  });
});
