// @vitest-environment happy-dom
/** The futures desk's old address, /trade/perps, as the beta's build opens it with the venue on: the desk, on the market the link names. */
import { expect, it, vi } from 'vitest';
import { betaRoomList } from '../beta-volt';
import { rooms } from '../navigation';
import betaScreens from '../beta-screens.json';
import { renderPart } from './harness';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.useFakeTimers({ toFake: ['Date'] });

const VENUE_ON = {
  enabled: true,
  available: true,
  test: true,
  label: 'TEST',
  chainId: 421614,
  venue: { id: 'test-venue', displayName: 'TEST venue', proofLevel: 'simulator' },
  builder: null,
};

it('/trade/perps lands on the futures desk and keeps the market', async () => {
  vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
  const route = '/trade/perps?symbol=ETH-PERP';
  const html = await renderPart({
    name: route,
    route,
    answer: ({ procedure }) => (procedure === '/api/v1/venue/status' ? { status: 200, json: VENUE_ON } : null),
  });
  expect(location.pathname + location.search).toBe('/trade/futures?symbol=ETH-PERP');
  expect(html).not.toContain('Not in this beta');
  expect(html).toContain('data-screen="perps"');
}, 120_000);
