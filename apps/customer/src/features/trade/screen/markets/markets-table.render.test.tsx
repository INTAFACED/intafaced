import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { betaRoomList } from '../../../../app/beta-volt';
import { betaHidden } from '../../../../app/feature-registry';
import { rooms } from '../../../../app/navigation';
import betaScreens from '../../../../app/beta-screens.json';
import { appPath } from '../../../../app/beta-links';
import type { Entry } from './select';

import { MarketsList } from './MarketsList';
import { Board } from './Board';
import { TestSessionProvider } from '../../../session';

const entry = (base: string, last: string, change: string): Entry => ({
  market: {
    symbol: `${base}-USDT`,
    base,
    quote: 'USDT',
    orderable: true,
    tickSize: '0.01',
    lotSize: '0.0001',
    minAmount: null,
    listedAt: null,
  },
  ticker: {
    symbol: `${base}-USDT`,
    last,
    bid: null,
    ask: null,
    open24h: null,
    high24h: '200',
    low24h: '1',
    change24h: null,
    changePct24h: change,
    baseVolume24h: '10',
    quoteVolume24h: null,
    windowStart: null,
    source: 'server',
  },
});

const rows = [entry('BTC', '100.5', '0.0123'), entry('ETH', '50.25', '-0.02')];

describe("the markets table and top cards in the beta's build", () => {
  afterEach(() => vi.unstubAllGlobals());
  const droppedLinks = (html: string) =>
    [...html.matchAll(/<a [^>]*href="([^"]+)"/g)]
      .map((match) => match[1]!)
      .filter((href) => {
        const path = appPath(href.replaceAll('&amp;', '&'));
        return path !== undefined && betaHidden(path);
      });

  it('names every pair, in Pro, with no link the beta would drop', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    expect(betaHidden('/trade/spot/BTC-USDT')).toBe(false);
    const table = renderToStaticMarkup(
      <TestSessionProvider value={{ session: null }}>
        <MarketsList
          label="Markets"
          entries={rows}
          mode="pro"
          density="comfortable"
          sort={null}
          onSortChange={() => {}}
          favorite={() => ({ signInHref: '/login' })}
          signedIn={false}
          loading={false}
          empty="No markets"
        />
      </TestSessionProvider>,
    );
    const board = renderToStaticMarkup(
      <TestSessionProvider value={{ session: null }}>
        <Board entries={rows} mode="pro" />
      </TestSessionProvider>,
    );
    for (const html of [table, board]) expect(droppedLinks(html)).toEqual([]);
    expect(table).toMatch(/BTC<span[^>]*>\/USDT<\/span>/);
    expect(table).toMatch(/ETH<span[^>]*>\/USDT<\/span>/);
    expect(board).toContain('BTC/USDT');
    expect(board).toContain('ETH/USDT');
    expect(board.match(/class="app-row__value app-num/g)).toHaveLength(2);
    expect(board.match(/data-testid="mkt-mover"/g)).toHaveLength(2);
    for (const html of [table, board]) {
      expect(html).toContain('href="/trade/spot/ETH-USDT"');
      expect(html).toContain('href="/trade/spot/BTC-USDT"');
    }
  });
});
