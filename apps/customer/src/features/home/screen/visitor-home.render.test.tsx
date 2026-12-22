// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { TestSessionProvider } from '../../session';
import { HomeMarkets } from './HomeMarkets';
import { listings, whatsMoving } from './select';

const never = () => new Promise(() => undefined);
const api = { query: never, mutate: never, call: never, rest: never, canWrite: () => false };

// Catches: a visitor on Home pressing a coin and being asked to sign in, because its own page needs an account.
it('a coin on Home opens the public Buy card for a visitor, and its own page for somebody signed in', () => {
  const markets = listings([{ symbol: 'BTC-USDC', base: 'BTC', quote: 'USDC', orderable: true }] as never);
  const doors = (signedIn: boolean) => {
    const view = document.createElement('div');
    view.innerHTML = renderToStaticMarkup(
      <TestSessionProvider value={{ session: null, userId: null, api: api as never }}>
        <HomeMarkets
          source="own"
          moving={whatsMoving(markets, { 'BTC-USDC': { last: '60000', changePct24h: '1' } } as never, 8)}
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
  expect(doors(false)).toEqual(['/trade/buy?asset=BTC']);
  expect(doors(true)).toEqual(['/coin/BTC']);
});
