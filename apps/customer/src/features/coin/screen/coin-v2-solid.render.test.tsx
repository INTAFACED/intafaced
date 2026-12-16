// @vitest-environment happy-dom
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AboutSection } from './AboutSection';
import { CoinChart } from './CoinChart';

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
  expect(host.querySelector('tbody tr:nth-child(2)')?.textContent).toContain('Unavailable');
  expect(host.textContent).not.toContain('777');
});
