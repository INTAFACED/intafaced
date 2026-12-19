import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { TestSessionProvider } from '../../session';
import { AlsoMoving } from './AlsoMoving';
import type { MarketRow, TickerRow } from './deps';

const market = (base: string) => ({ symbol: `${base}-PERP`, base, quote: 'USDC', orderable: true }) as MarketRow;
const ticker = (symbol: string) => ({ symbol, last: '100', changePct24h: '0.05', quoteVolume24h: '900' }) as TickerRow;

// Catches: "xyz:TSLA" under a market's name on a coin page, and its row leading to a coin page that does not exist.
it('names a venue-listed market without its prefix and opens it where it trades', () => {
  const markets = [market('xyz:TSLA'), market('ETH')];
  const html = renderToStaticMarkup(
    <TestSessionProvider value={{ userId: null, api: { rest: () => new Promise(() => undefined) } }}>
      <AlsoMoving
        asset="BTC"
        markets={markets}
        perpetuals={new Set(markets.map((m) => m.symbol))}
        tickers={{ status: 'ready', asOf: 1, data: Object.fromEntries(markets.map((m) => [m.symbol, ticker(m.symbol)])) }}
        venue={false}
      />
    </TestSessionProvider>,
  );
  expect(html).toContain('TSLA-PERP');
  expect(html).not.toContain('xyz:');
  expect(html).toContain('href="/trade/futures/xyz%3ATSLA-PERP"');
  expect(html).toContain('href="/coin/ETH"');
});
