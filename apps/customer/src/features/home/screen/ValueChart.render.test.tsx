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
  // Catches: a freshly funded account with 1 balance point falling through to home-value-empty prose above live range chips instead of showing the dated reading.
  it('shows one reading without inventing a trend when a funded bank account has a single data point', () => {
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
    expect(html).toContain('$25.00');
    const masked = renderToString(<ValueChartView range="1D" hidden value={value} />);
    expect(masked).not.toContain('25.00');
    expect(html).toContain('First reading');
    expect(html).not.toContain('app-chart--gain');
    expect(html).not.toContain('data-line=');
    expect(html).not.toContain('data-testid="home-value-empty"');
  });

  // Catches: a freshly funded venue trading account with 1 balance point hiding the chart under empty-state prose.
  it('shows one reading without inventing a trend when a funded trading account has a single data point', () => {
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
    expect(html).toContain('$100.00');
    const masked = renderToString(<ValueChartView range="1D" hidden value={value} />);
    expect(masked).not.toContain('100.00');
    expect(html).toContain('First reading');
    expect(html).not.toContain('app-chart--gain');
    expect(html).not.toContain('data-line=');
    expect(html).not.toContain('data-testid="home-value-empty"');
  });

  // Catches: a masked history leaking prices through the keyboard readout.
  it('exposes the actual closing point for keyboard inspection only while balances are visible', () => {
    const value = homeValueOf({
      range: '1D',
      bank: {
        status: 'ready',
        data: {
          points: [
            { at: AT, valueUsd: '25.00' },
            { at: NOW.toISOString(), valueUsd: '33.12' },
          ],
        },
      },
      owner: null,
      history: {},
      whole: undefined,
      now: NOW,
    });
    const visible = renderToString(<ValueChartView range="1D" hidden={false} value={value} />);
    expect(visible).toContain('aria-valuetext="$33.12');
    expect(visible).toContain('aria-valuemax="1"');
    const masked = renderToString(<ValueChartView range="1D" hidden value={value} />);
    expect(masked).not.toMatch(/aria-valuetext|33\.12|25\.00|data-line=/);
  });
  // Catches: irregular readings drawn at equal distances and a sub-cent gain disappearing into two identical rounded labels.
  it('positions readings by time and preserves sub-cent differences on the scale', () => {
    const value = homeValueOf({
      range: '1D',
      bank: {
        status: 'ready',
        data: {
          points: [
            { at: AT, valueUsd: '25.001' },
            { at: '2026-12-14T11:15:00.000Z', valueUsd: '25.002' },
            { at: NOW.toISOString(), valueUsd: '25.003' },
          ],
        },
      },
      owner: null,
      history: {},
      whole: undefined,
      now: NOW,
    });
    const host = document.createElement('div');
    host.innerHTML = renderToString(<ValueChartView range="1D" hidden={false} value={value} />);
    expect(host.querySelector('[data-line]')?.getAttribute('d')).toBe('M0 92 L250 50 L1000 8');
    expect(Array.from(host.querySelectorAll('.app-scale__values span'), (s) => s.textContent)).toEqual(['$25.003', '$25.001']);
    expect(host.querySelector('[role="slider"]')?.getAttribute('aria-valuetext')).toContain('$25.003');
  });
  it('shows a level close without a gain or loss signal', () => {
    const value = homeValueOf({
      range: '1D',
      bank: {
        status: 'ready',
        data: {
          points: [
            { at: AT, valueUsd: '25.00' },
            { at: NOW.toISOString(), valueUsd: '25.00' },
          ],
        },
      },
      owner: null,
      history: {},
      whole: undefined,
      now: NOW,
    });
    const html = renderToString(<ValueChartView range="1D" hidden={false} value={value} />);
    expect(html).toContain('app-chart--flat');
    expect(html).toContain('data-line=');
    expect(html).not.toMatch(/app-chart--(gain|loss)/);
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
