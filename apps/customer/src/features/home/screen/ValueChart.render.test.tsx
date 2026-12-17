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
    expect(host.querySelector('[data-line]')?.getAttribute('d')).toBe('M0 92L250 50L1000 8');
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

  // Catches: painting a deposit as earned profit, ignoring fees, or assuming a missing price or unproven opening is zero.
  it('uses the selected range opening only when the bank reconciles performance net of fees with no transfers', () => {
    const bridge = {
      openingUsd: '100',
      closingUsd: '109',
      depositsUsd: '0',
      withdrawalsUsd: '0',
      otherFlowsUsd: '0',
      marketMoveUsd: '10',
      feesUsd: '1',
      missing: [],
    };
    const draw = (changes: Partial<typeof bridge> & { flowFree?: boolean }, end = '109', middle: string | null = '100') => {
      const value = homeValueOf({
        range: '1D',
        bank: {
          status: 'ready',
          data: {
            points: [
              { at: AT, valueUsd: '100' },
              { at: '2026-12-14T11:30:00.000Z', valueUsd: middle },
              { at: NOW.toISOString(), valueUsd: end },
            ],
            interval: '1h',
            bridge: { ...bridge, ...changes },
          },
        },
        owner: null,
        history: {},
        whole: undefined,
        now: NOW,
      });
      return renderToString(<ValueChartView value={value} range="1D" hidden={false} />);
    };
    const gain = draw({});
    expect(gain).toContain('app-scale__wedge app-gain');
    expect(gain).toContain('app-scale__close app-gain');
    expect(gain).toContain('Balance change +$9.00');
    const wash = /<linearGradient[^>]+class="app-gain"/;
    expect(gain).not.toMatch(wash);
    expect(draw({ flowFree: false })).not.toMatch(wash);
    expect(draw({ flowFree: false })).not.toContain('app-scale__close');
    expect(draw({ flowFree: true })).toMatch(wash);
    expect(draw({ flowFree: true, depositsUsd: '9' })).not.toMatch(wash);
    expect(draw({ flowFree: true }, '109', null)).not.toMatch(wash);
    const spike = draw({}, '109', '5000');
    expect(spike).toContain('app-scale__close app-gain');
    expect(spike.match(/<svg[^>]*>.*?<\/svg>/g)?.join('')).not.toMatch(/class="app-gain"|stroke="var\(--app-gain\)"/);
    expect(draw({ closingUsd: '99', marketMoveUsd: '0' }, '99')).toContain('app-scale__wedge app-down');
    for (const html of [
      draw({ depositsUsd: '9', marketMoveUsd: '1' }),
      draw({ depositsUsd: '100', withdrawalsUsd: '100' }),
      draw({ otherFlowsUsd: '9', marketMoveUsd: '1' }),
      draw({ feesUsd: '0' }),
      draw({ openingUsd: '101', marketMoveUsd: '9' }),
      draw({}, '109', null),
      draw({ closingUsd: '100', marketMoveUsd: '1' }, '100'),
    ])
      expect(html).not.toMatch(/app-gain|app-down/);
  });
});
