// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AboutSection } from './AboutSection';
import { CoinChart } from './CoinChart';
import { CoinPrices } from './coin-prices';
import { PriceCard } from './PriceCard';
import type { TickerRow } from './deps';
import { TestSessionProvider } from '../../session';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const COIN_DIR = resolve(import.meta.dirname);

describe('coin V2 bioluminescent solid posture (project-state decision PR #4930, project-state decision PR #4936)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T12:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  // Catches: reintroducing coin-app.css or legacy coin-words wrapper markup on /coin/:asset, which TypeScript and oxlint allow.
  it('deletes coin-app.css and renders AboutSection with APP PLine and zero legacy coin-words wrapper (project-state decision PR #4930, project-state decision PR #4936)', () => {
    expect(existsSync(resolve(COIN_DIR, 'coin-app.css'))).toBe(false);
    const html = renderToStaticMarkup(<AboutSection asset="BTC" name="Bitcoin" onDetails={() => undefined} />);
    expect(html).toContain('class="app-pline"');
    expect(html).not.toContain('coin-words');
  });

  // Catches: dropping APP Chart's built-in side axis or regressing to coin-axis/coin-xaxis CSS hooks, which types and lint do not forbid.
  it('renders CoinChart with built-in APP Chart side axis and zero coin-axis override classes (project-state decision PR #4930, project-state decision PR #4936)', () => {
    const html = renderToStaticMarkup(
      <CoinChart
        candles={[
          { t: 1_700_000_000_000, o: '65000', h: '66000', l: '64500', c: '65500', v: '100', filled: false },
          { t: 1_700_003_600_000, o: '65500', h: '67000', l: '65200', c: '66800', v: '120', filled: false },
        ]}
        range="1D"
        timeZone="UTC"
        label="Price chart of BTC"
        onScrub={() => undefined}
      />,
    );
    expect(html).toContain('app-chart__side');
    expect(html).not.toContain('coin-axis');
    expect(html).not.toContain('coin-xaxis');
  });
});

// Catches: exposing a synthetic carry candle as an observed trade or joining the two actual closes across it.
it('leaves a gap in place of a carry candle in the plot and data table', () => {
  const row = { t: 1_700_000_000_000, o: '12', h: '15', l: '10', c: '13', v: '14', filled: false };
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(
    <CoinChart
      candles={[row, { ...row, t: row.t + 300000, c: '777', filled: true }, { ...row, t: row.t + 600000, c: '11' }]}
      range="1D"
      timeZone="UTC"
      label="Price chart of BTC"
      onScrub={() => undefined}
    />,
  );
  expect(host.querySelector('[data-line]')?.getAttribute('d')?.match(/M/g)).toHaveLength(2);
  expect(host.querySelectorAll('tbody tr')).toHaveLength(3);
  const missingRow = host.querySelector('tbody tr:nth-child(2)');
  expect(missingRow?.querySelector('th[scope="row"]')?.textContent).toBeTruthy();
  expect(missingRow?.querySelectorAll('td')).toHaveLength(1);
  expect(missingRow?.querySelector('td')?.getAttribute('colspan')).toBe('5');
  expect(missingRow?.querySelector('td')?.textContent).toBe('Unavailable');
  expect(host.textContent).not.toContain('777');
});

// Catches: 1D filled first candle losing valid ticker 24h change, or scrubbing a missing candle leaking a synthetic price or live change.
it('uses fresh 1D ticker fallback on a filled first candle and suppresses synthetic price and live change when scrubbing a missing candle', async () => {
  vi.useFakeTimers();
  const nowMs = Date.parse('2026-12-14T12:00:00Z');
  vi.setSystemTime(nowMs);
  const stepMs = 300_000;
  const fromMs = nowMs - 287 * stepMs;
  const rows = [
    [fromMs - stepMs, '100', '100', '100', '777', '1'],
    [nowMs - stepMs, '65000', '66000', '64500', '66000', '10'],
    [nowMs, '66000', '67000', '65800', '67000', '12'],
  ];
  const api = { rest: async () => ({ ok: true as const, data: rows }) };
  const ticker: TickerRow = {
    symbol: 'BTC-USDT',
    last: '67812.40',
    bid: null,
    ask: null,
    open24h: '66000.00',
    high24h: null,
    low24h: null,
    change24h: null,
    changePct24h: null,
    baseVolume24h: null,
    quoteVolume24h: null,
    windowStart: null,
    source: 'server',
  };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(
        <TestSessionProvider value={{ api, userId: 'u-1' }}>
          <CoinPrices venue={{ status: 'ready', asOf: nowMs, data: { 'BTC-USDT': ticker } }}>
            <PriceCard
              asset="BTC"
              name="Bitcoin"
              market={null}
              symbol="BTC-USDT"
              quote="USDT"
              tickSize="0.01"
              perpetual={false}
              keys={null}
            />
          </CoinPrices>
        </TestSessionProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(host.querySelector('[data-testid="change"]')?.textContent).toContain('1,812.40');
    expect(host.querySelector('[data-testid="change"]')?.textContent).toContain('past 24 h');

    const slider = host.querySelector<HTMLElement>('[role="slider"]')!;
    act(() => {
      slider.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
    });
    expect(host.querySelector('[data-testid="scrub-price"]')?.textContent).toBe('—');
    expect(host.querySelector('[data-testid="change"]')?.textContent).not.toContain('1,812.40');
    expect(host.querySelector('[data-testid="change"]')?.textContent).toContain('—');
    expect(host.textContent).not.toContain('777');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  }
});
