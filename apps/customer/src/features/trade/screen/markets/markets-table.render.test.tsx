import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { betaRoomList } from '../../../../app/beta-volt';
import { betaHidden } from '../../../../app/feature-registry';
import { rooms } from '../../../../app/navigation';
import betaScreens from '../../../../app/beta-screens.json';
import { appPath } from '../../../../app/beta-links';
import type { Entry } from './select';

// Server rendering has no browser store or session.
vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../../../session/session', () => ({ useSession: () => ({ session: null }) }));

import { MarketsTable } from './MarketsTable';
import { Board } from './Board';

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

// The beta's build draws a link to a room it hides as nothing, with every word inside it (src/app/beta-links.ts).
// With the beta's own room list, a row must name its pair outside any link the beta drops. The spot desk is in Volt,
// so its link stays; a room the beta hides still may not carry a pair's name.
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
    expect(betaHidden('/trade/spot/BTC-USDT')).toBe(false); // an Order 1 step shows the desk: the beta shows it
    const table = renderToStaticMarkup(
      <MarketsTable label="Markets" entries={rows} mode="pro" columns={['name', 'price', 'action']} sort={null} onSortChange={() => {}} />,
    );
    // The board above the list (hero and movers) replaced the top cards; the same guard holds for its links.
    const board = renderToStaticMarkup(<Board entries={rows} mode="pro" />);
    for (const html of [table, board]) expect(droppedLinks(html)).toEqual([]);
    expect(table).toMatch(/BTC<span[^>]*>\/USDT<\/span>/);
    expect(table).toMatch(/ETH<span[^>]*>\/USDT<\/span>/);
    expect(board).toContain('BTC/USDT');
    expect(board).toContain('ETH/USDT');
    expect(board.match(/class="lt-mover"/g)).toHaveLength(2);
    expect(board).toMatch(/href="\/trade\/spot\/BTC-USDT"/);
  });
});
