// @vitest-environment happy-dom
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ValueChartView, homeValueOf } from './ValueChart';

const NOW = new Date('2026-12-14T12:00:00.000Z');
const AT = '2026-12-14T11:00:00.000Z';

describe('Home ValueChart 1-point funded baseline', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });

  afterEach(() => {
    vi.useRealTimers();
  });
  // Catches: a freshly funded account with 1 balance point falling through to home-value-empty prose above live range chips instead of drawing a flat emerald baseline.
  it('draws a flat gain baseline chart when a funded bank account has a single data point', () => {
    const value = homeValueOf({
      range: '1D',
      bank: { status: 'ready', data: { points: [{ at: AT, valueUsd: '25.00' }] } },
      owner: null,
      history: {},
      whole: undefined,
      now: NOW,
    });
    const html = renderToString(<ValueChartView range="1D" hidden={false} value={value} />);
    expect(html).toContain('data-testid="home-value-chart"');
    expect(html).toContain('data-of="total"');
    expect(html).toContain('app-chart--gain');
    expect(html).toContain('M0.0 50.0 L1000.0 50.0');
    expect(html).not.toContain('data-testid="home-value-empty"');
  });

  // Catches: a freshly funded venue trading account with 1 balance point hiding the chart under empty-state prose.
  it('draws a flat gain baseline chart when a funded trading account has a single data point', () => {
    const series = [{ at: AT, value: '100.00' }];
    const value = homeValueOf({
      range: '1D',
      bank: { status: 'ready', data: { points: [] } },
      owner: '0x1111111111111111111111111111111111111111',
      history: { data: { value: { accountValue: { known: true, value: series } } }, failure: null },
      whole: { known: true, value: series },
      now: NOW,
    });
    const html = renderToString(<ValueChartView range="1D" hidden={false} value={value} />);
    expect(html).toContain('data-testid="home-value-chart"');
    expect(html).toContain('data-of="trading-account"');
    expect(html).toContain('app-chart--gain');
    expect(html).toContain('M0.0 50.0 L1000.0 50.0');
    expect(html).not.toContain('data-testid="home-value-empty"');
  });

  // Catches: an unfunded account with zero non-zero points drawing a fake flat line instead of the honest empty state.
  it('keeps the honest empty state when no funded balance point exists', () => {
    const value = homeValueOf({
      range: '1D',
      bank: { status: 'ready', data: { points: [{ at: AT, valueUsd: '0' }] } },
      owner: null,
      history: {},
      whole: undefined,
      now: NOW,
    });
    const html = renderToString(<ValueChartView range="1D" hidden={false} value={value} />);
    expect(html).toContain('data-testid="home-value-empty"');
    expect(html).not.toContain('data-testid="home-value-chart"');
  });
});
