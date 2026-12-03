import { describe, expect, it } from 'vitest';
import * as React from 'react';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { MarketHeader, MarketTable, MarketTile, MoverTile, StatStrip, type MarketRow } from '../index.js';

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
  it('draws a market with its name, end-aligned figures, its line and a link to its desk', () => {
    const html = renderToStaticMarkup(
      <MarketTable labels={labels} rows={[btc]} action={() => <a href="/t">Trade</a>} actionLabel="Trade" />,
    );
    expect(html).toContain('class="lt-market-symbol">BTC</span>');
    expect(html).toContain('class="lt-market-full">Bitcoin</span>');
    // The symbol stands over its name, in one stacked block beside the coin.
    expect(html).toContain(
      '<span class="lt-market-text"><span class="lt-market-symbol">BTC</span><span class="lt-market-full">Bitcoin</span></span>',
    );
    expect(html).toContain('href="/trade/spot/BTC-USD"');
    expect(html).toMatch(/data-label="Price" data-align="end">.*\$97,240\.12/);
    expect(html).toContain('data-direction="up"');
    expect(html).toContain('lt-spark');
    expect(html).toContain('$41.2B');
    expect(html).toContain('class="lt-market-action"');
  });

  it('leaves out the line and volume columns when no row has them', () => {
    const html = renderToStaticMarkup(<MarketTable labels={labels} rows={[{ ...btc, trend: undefined, volume: undefined }]} />);
    expect(html).not.toContain('7 days');
    expect(html).not.toContain('Volume');
  });

  it('holds its shape with placeholder rows while loading, and says it is busy', () => {
    const html = renderToStaticMarkup(<MarketTable labels={labels} rows={[]} loadingRows={3} />);
    expect(html).toContain('aria-busy="true"');
    expect(html.match(/lt-market-bone/g)).toHaveLength(3);
    expect(html).toContain('data-loading="true"');
  });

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

  it('numbers its rows, adds the extra columns, and leaves out the change with no label for it', () => {
    const html = desk();
    expect(html).toContain('<span class="lt-market-rank">1</span>');
    expect(html).toContain('<span class="lt-market-rank">2</span>');
    expect(html).toContain('oi-BTC-USD');
    expect(html).not.toContain('data-label="24h"');
    expect(html).not.toContain('+1.84%');
  });

  it('marks a numbered table and whether it has a change, so the phone layout places its cells one later', () => {
    expect(desk()).toMatch(/class="lt-market-table" data-numbered="true">/);
    expect(desk({ labels: { caption: 'Markets', market: 'Market', price: 'Mark', change: '24h' } })).toContain(
      'data-numbered="true" data-change="true"',
    );
    const plain = renderToStaticMarkup(<MarketTable labels={labels} rows={[btc]} />);
    expect(plain).not.toContain('data-numbered');
    expect(plain).not.toContain('data-change');
  });

  it('is a grid named by its caption, its picked row marked, each market a pressed-or-not key with its own name', () => {
    const html = desk();
    expect(html).toContain('role="grid"');
    expect(html).toMatch(/<tr[^>]*data-selected="true"[^>]*aria-selected="true"/);
    expect(html).toContain('aria-pressed="true" aria-label="ETH-USD · TEST venue"');
    expect(html).toContain('aria-pressed="false" aria-label="BTC-USD · TEST venue"');
  });

  it('sorts by its market, mark and extra headers, the one in force marked', () => {
    const html = desk();
    expect(html.match(/class="lt-sort"/g)).toHaveLength(3);
    expect(html).toContain('aria-sort="descending"');
    // Without onSort no header is a key.
    expect(desk({ onSort: undefined })).not.toContain('class="lt-sort"');
  });

  it('keeps sort keys of its own for a phone, outside the header row it hides there, the one in force saying its order', () => {
    const words = { group: 'Sort the list', highFirst: 'Highest first', lowFirst: 'Lowest first', aToZ: 'A to Z', zToA: 'Z to A' };
    const draw = (sort: { columnId: string; direction: 'asc' | 'desc' } | null, onSort?: () => void) =>
      renderToStaticMarkup(<MarketTable labels={{ ...labels, sort: words }} rows={[btc]} sort={sort} onSort={onSort} />);
    const html = draw({ columnId: 'change', direction: 'desc' }, () => undefined);
    const group = html.slice(html.indexOf('<div class="lit-chips lt-market-sorts"'), html.indexOf('<table'));
    expect(group).toContain('role="group" aria-label="Sort the list"');
    expect([...group.matchAll(/<button[^>]*>([^<]*)/g)].map((m) => m[1])).toEqual(['Market', 'Price', '24h']);
    expect(group).toMatch(/aria-pressed="true" aria-description="Highest first" data-direction="desc">24h/);
    expect(draw({ columnId: 'market', direction: 'asc' }, () => undefined)).toMatch(
      /aria-description="A to Z" data-direction="asc">Market/,
    );
    // Without onSort there is nothing to sort, so no keys.
    expect(draw(null)).not.toContain('lt-market-sorts');
    // The keys show only where the header row steps aside: hidden by default, shown in the phone's container rule.
    const css = readFileSync(new URL('./components.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\n\.lt-market-sorts \{\s*display: none;/);
    const phone = css.slice(css.indexOf('@container room (max-width: 599px) {\n  .lt-market-table .lt-table thead'));
    expect(phone.slice(0, phone.indexOf('\n}\n'))).toMatch(/\.lt-market-sorts \{\s*display: flex;/);
  });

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

  it('scrolls sideways in its own labelled region when asked, never widening the page', () => {
    expect(desk({ scroll: true })).toContain('class="lt-table-scroll" tabindex="0" role="region" aria-label="Markets"');
    expect(desk()).not.toContain('lt-table-scroll');
  });

  it('draws no pick key while it loads or without onSelect', () => {
    expect(desk({ rows: [], loadingRows: 3 })).not.toContain('lt-market-pick');
    expect(desk({ onSelect: undefined })).not.toContain('lt-market-pick');
  });
});

describe('MoverTile', () => {
  it('draws a mover as a link with its change toned by its sign', () => {
    const html = renderToStaticMarkup(<MoverTile symbol="DOGE" price="0.38120" change="−4.94%" trend={['2', '1']} href="/m/DOGE" />);
    expect(html).toContain('<a class="lt-mover" href="/m/DOGE">');
    expect(html).toContain('data-direction="down"');
  });

  it('draws the coin’s mark from `asset` when the symbol is a whole pair, keeping the pair’s words', () => {
    const pair = renderToStaticMarkup(<MoverTile symbol="BTC/USDT" asset="BTC" price="1" change="+1%" />);
    expect(pair).toContain('<svg');
    expect(pair).toContain('BTC/USDT');
    // Without `asset`, the pair's name has no art: the lettered disc, never a guessed logo.
    expect(renderToStaticMarkup(<MoverTile symbol="BTC/USDT" price="1" change="+1%" />)).not.toContain('<svg');
  });
});

describe('StatStrip', () => {
  it('draws label-over-figure pairs, keeps test ids, tones by sign and dashes an unknown', () => {
    const html = renderToStaticMarkup(
      <StatStrip
        label="Contract"
        cells={[
          { key: 'mark', label: 'Mark', value: '97,240.12', 'data-testid': 'mark' },
          { key: 'funding', label: 'Funding 1h', value: '+0.0012%', tone: 'up' },
          { key: 'oi', label: 'Open interest', value: null },
          { key: 'family', label: 'Family', value: 'Perpetual', num: false },
        ]}
      />,
    );
    expect(html).toContain('<dl class="lt-stat-strip" aria-label="Contract">');
    expect(html).toContain('<dt>Mark</dt><dd class="lt-num" dir="ltr" data-testid="mark">97,240.12</dd>');
    expect(html).toContain('data-direction="up"');
    expect(html).toContain('<dt>Open interest</dt><dd class="lt-num" dir="ltr">—</dd>');
    expect(html).toContain('<dt>Family</dt><dd>Perpetual</dd>');
  });
});

describe('MarketHeader', () => {
  it('names the market, draws the last price with its change, then its figures and aside', () => {
    const html = renderToStaticMarkup(
      <MarketHeader
        label="Market"
        asset="BTC"
        symbol="BTC-PERP"
        name="Bitcoin perpetual"
        badges={<span className="lt-test">TEST</span>}
        price="97,240.12"
        change="+1.84%"
        priceTestId="venue-last"
        stats={[{ key: 'bid', label: 'Best bid', value: '97,240.00' }]}
        aside="As of 10:41"
        data-testid="market-header"
      />,
    );
    expect(html).toContain('<section class="lt-market-header" aria-label="Market" data-testid="market-header">');
    expect(html).toContain('BTC-PERP');
    expect(html).toContain('data-testid="venue-last"');
    expect(html).toContain('data-direction="up"');
    expect(html).toContain('<dt>Best bid</dt>');
    expect(html).toContain('As of 10:41');
  });

  it('draws a dash, never a zero, when there is no print', () => {
    const html = renderToStaticMarkup(<MarketHeader label="Market" asset="PURR" symbol="PURR/USDC" price={null} change={null} />);
    expect(html).toContain('data-unknown="true"');
    expect(html).not.toContain('lt-stat-strip');
  });

  it('leaves out a 24h change the venue does not publish, so no dash sits beside the price', () => {
    const html = renderToStaticMarkup(<MarketHeader label="Market" asset="PURR" symbol="PURR/USDC" price="4.5342" change={null} />);
    expect(html).not.toContain('data-slot="pct"');
    expect(html).toContain('4.5342');
  });
});

describe('MoverTile quote', () => {
  it('draws the quote side quieter after the symbol, so two pairs of one coin read apart', () => {
    const html = renderToStaticMarkup(<MoverTile symbol="BTC" quote="USDT" price="65,337.43" change="+0.47%" />);
    expect(html).toContain('<span class="lt-market-symbol">BTC</span><span class="lt-market-full">/USDT</span>');
  });
});

describe('big figures draw their cents as the look sets them', () => {
  it('splits two-place cents on a tile price, keeps a coin price whole, and leaves a table price full', () => {
    expect(renderToStaticMarkup(<MoverTile symbol="BTC" price="$64,827.55" change="+0.47%" />)).toContain(
      '$64,827<span class="lt-cents">.55</span>',
    );
    expect(renderToStaticMarkup(<MoverTile symbol="PURR" price="0.21840" change="+12.46%" />)).toContain('>0.21840</span>');
    const table = renderToStaticMarkup(<MarketTable labels={labels} rows={[btc]} />);
    expect(table).toContain('$97,240.12');
    expect(table).not.toContain('lt-cents');
  });
});

describe('MarketTile', () => {
  it('draws the pair, its change and its last price, and marks the market the desk is on', () => {
    const html = renderToStaticMarkup(<MarketTile symbol="BTC-USD" price="97,240.12" change="+1.84%" selected />);
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('<span class="lt-market-symbol">BTC-USD</span>');
    expect(html).toContain('+1.84%');
    expect(html).toContain('lt-market-tile-price');
  });

  it('leaves out a price and a change the venue does not publish, never a dash', () => {
    const html = renderToStaticMarkup(<MarketTile symbol="PURR/USDC" price={null} change={null} />);
    expect(html).toContain('aria-pressed="false"');
    expect(html).not.toContain('data-slot="pct"');
    expect(html).not.toContain('lt-market-tile-price');
    expect(html).not.toContain('data-unknown');
  });
});
