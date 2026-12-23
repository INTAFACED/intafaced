// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { TestSessionProvider } from '../../session';
import { HomeMarkets } from './HomeMarkets';
import { listings, whatsMoving, withPerpetuals } from './select';

const never = () => new Promise(() => undefined);
const api = { query: never, mutate: never, call: never, rest: never, canWrite: () => false };

// Catches: a visitor on Home pressing a coin and landing on the trading desk instead of that coin's page.
it('a coin on Home opens its own page, and a future opens the desk only for somebody signed in (#16700)', () => {
  const spot = listings([{ symbol: 'BTC-USDC', base: 'BTC', quote: 'USDC', orderable: true }] as never);
  const markets = withPerpetuals(spot, [{ symbol: 'ALGO-PERP', base: 'ALGO', quote: 'USDC', orderable: true }] as never);
  const tickers = { 'BTC-USDC': { last: '60000', changePct24h: '2' }, 'ALGO-PERP': { last: '0.1', changePct24h: '1' } };
  const doors = (signedIn: boolean) => {
    const view = document.createElement('div');
    view.innerHTML = renderToStaticMarkup(
      <TestSessionProvider value={{ session: null, userId: null, api: api as never }}>
        <HomeMarkets
          source="own"
          moving={whatsMoving(markets, tickers as never, 8)}
          signedIn={signedIn}
          tall
          tickers={{ status: 'ready', data: {} } as never}
          loading={false}
          broken={false}
        />
      </TestSessionProvider>,
    );
    return [...view.querySelectorAll('[data-market] a')].map((a) => a.getAttribute('href'));
  };
  expect(doors(false)).toEqual(['/coin/BTC', '/coin/ALGO']);
  expect(doors(true)).toEqual(['/coin/BTC', '/trade/futures/ALGO-PERP']);
});
