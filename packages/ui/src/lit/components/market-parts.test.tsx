import { describe, expect, it } from 'vitest';
import * as React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarketHeader, MarketTable, type MarketRow } from '../index.js';

const labels = { caption: 'Markets', market: 'Market', price: 'Price', change: '24h', trend: '7 days', volume: 'Volume' };
const btc: MarketRow = {
  id: 'BTC-USD',
  symbol: 'BTC',
  name: 'Bitcoin',
  price: '$97,240.12',
  change: '+1.84%',
  trend: ['1', '2', '3'],
  volume: '$41.2B',
  href: '/trade/spot/BTC-USD',
};

describe('MarketTable', () => {
  it('shows an unknown price as a dash, never a made-up figure', () => {
    expect(renderToStaticMarkup(<MarketTable labels={labels} rows={[{ ...btc, price: null }]} />)).toContain('—');
  });
});

describe('MarketTable as a desk watchlist', () => {
  const eth: MarketRow = { id: 'ETH-USD', symbol: 'ETH', price: '$3,100.00', change: null };
  const desk = (extra: Partial<React.ComponentProps<typeof MarketTable>> = {}) =>
    renderToStaticMarkup(
      <MarketTable
        labels={{ caption: 'Markets', market: 'Market', price: 'Mark' }}
        rows={[btc, eth]}
        numbered="#"
        columns={[{ key: 'oi', label: 'Open interest', align: 'end', sortType: 'decimal', cell: (r) => `oi-${r.id}` }]}
        sort={{ columnId: 'oi', direction: 'desc' }}
        onSort={() => undefined}
        selected="ETH-USD"
        onSelect={() => undefined}
        pickLabel={(r) => `${r.id} · TEST venue`}
        dense
        {...extra}
      />,
    );

  it('keeps extra figure columns marked and visible with their labels on a phone (#12596)', () => {
    const html = desk();
    expect(html).toMatch(/<td[^>]*data-extra="true"[^>]*data-label="Open interest"[^>]*>.*oi-BTC-USD/);
    // Core cells (rank, market, mark) stay without data-extra, and plain tables' trend/volume/action do too.
    expect(html).not.toMatch(/data-extra="true"[^>]*data-label="Mark"/);
    const plain = renderToStaticMarkup(
      <MarketTable labels={labels} rows={[btc]} action={() => <a href="/t">Trade</a>} actionLabel="Trade" />,
    );
    expect(plain).not.toContain('data-extra');
    // Phone rules keep data-extra cells out of display: none and show them labelled below the row's headline.
    const css = readFileSync(new URL('./components.css', import.meta.url), 'utf8');
    const phone = css.slice(css.indexOf('@container room (max-width: 599px) {\n  .lt-market-table .lt-table thead'));
    const marketSection = phone.slice(0, phone.indexOf('\n/* On a phone a row of market tiles'));
    expect(marketSection).toMatch(/td\[data-extra\] \{[^}]*display: flex;/);
    expect(marketSection).toMatch(/td\[data-extra\]::before \{[^}]*content: attr\(data-label\);/);
    expect(marketSection).not.toMatch(/:not\(\[data-change\]\) \.lt-table td:nth-child\(4\)\s*\{/);
    expect(marketSection).not.toMatch(/td:nth-child\(n \+ [45]\)\s*[,{]/);
  });
});

describe('a phone-width table keeps its header for screen readers (#14561)', () => {
  it('hides a thead from sight only, never with display: none, which drops its column headers and row group', () => {
    const css = readFileSync(new URL('./components.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const heads = [...css.matchAll(/([^{}]*\bthead)\s*\{([^}]*)\}/g)].map(([, sel, body]) => ({ sel: sel!.trim(), body: body! }));
    expect(heads.map((h) => h.sel)).toEqual(
      expect.arrayContaining(['.lt-market-table .lt-table thead', ".lt-table[data-phone='line'] thead"]),
    );
    for (const { sel, body } of heads) {
      expect(body, sel).not.toMatch(/display:\s*none/);
      if (/position:\s*absolute/.test(body)) expect(body, sel).toMatch(/clip-path:\s*inset\(50%\)/);
    }
  });

  it("takes the hidden header's sort keys out of reach and names each column with its words alone", () => {
    const css = readFileSync(new URL('./components.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const head of ['.lt-market-table .lt-table thead', ".lt-table[data-phone='line'] thead"]) {
      const rule = (part: string) => css.match(new RegExp(`${head.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} ${part}\\s*\\{([^}]*)\\}`))?.[1];
      expect(rule('\\.lt-sort'), head).toMatch(/display:\s*none/);
      expect(rule('th\\[data-said\\]::before'), head).toMatch(/content:\s*attr\(data-said\)/);
    }
  });
});

describe('MarketHeader', () => {
  it('draws a dash, never a zero, when there is no print', () => {
    const html = renderToStaticMarkup(<MarketHeader label="Market" asset="PURR" symbol="PURR/USDC" price={null} change={null} />);
    expect(html).toContain('data-unknown="true"');
    expect(html).not.toContain('lt-stat-strip');
  });
});
