// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { LastPrice } from './PerpsChartLive';

const print = { tradeId: 't1', price: '1.234', size: '5', side: 'buy', at: '2026-12-23T15:00:00.000Z' };
const busy = { ok: false, reason: 'error', status: 503, message: 'TEST busy' };
const read = (data: unknown, failure: unknown = null) => ({ data, failure, reload: () => undefined });

// Catches: “No trades on the venue” on a market that has them, because its price wasn't read yet; a tester met it on the beta.
it.each([
  ['is being read', read(null), undefined, 'Reading the price…'],
  ['could not be read', read(null, busy), undefined, 'Price not read'],
  ['is only known from the day’s figures', read(null), '1.2', '1.2'],
  ['is there', read({ asOf: print.at, value: [print] }), undefined, '1.234'],
  ['has never been made', read({ asOf: print.at, value: [] }), undefined, 'No trades on the venue'],
])('a last price that %s says so', async (_name, tape, otherwise, says) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <TestVenueProvider api={{}} read={() => tape as never}>
        <LastPrice symbol="CAKE-PERP" otherwise={otherwise} onNewest={() => undefined} />
      </TestVenueProvider>,
    ),
  );
  expect(host.textContent).toBe(says);
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
