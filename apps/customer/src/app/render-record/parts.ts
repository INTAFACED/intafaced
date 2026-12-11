import type { Part } from './harness';

/**
 * States the TEST account alone never shows, each named after the room it is drawn in. A change that only shows in one
 * of these is still a change in what a person sees.
 */
export const STATES: Part[] = [
  {
    // A standing order the bank answers with revision 0: the app refuses the list (a revision is a positive number)
    // instead of showing a row it cannot change safely.
    name: '/bank/transfers#standing-order-revision-0',
    route: '/bank/transfers',
    answer: ({ module, procedure }) =>
      module === 'bank' && procedure === 'transfers.listSchedules'
        ? {
            status: 200,
            json: {
              result: {
                data: [
                  {
                    id: 'sched_test_1',
                    assetId: 'USDC',
                    amount: '25.00',
                    cadence: 'monthly',
                    startsAt: '2026-10-01T00:00:00.000Z',
                    endsAt: null,
                    nextRunAt: '2026-11-01T00:00:00.000Z',
                    status: 'active',
                    revision: 0,
                    toSpaceId: null,
                  },
                ],
              },
            },
          }
        : null,
  },
  {
    // Every bank read meets a network that is down: what each panel of the bank room says when it cannot reach us.
    name: '/bank#network-down',
    route: '/bank',
    answer: ({ module }) => (module === 'bank' ? 'network-down' : null),
  },
  {
    // The account overview (issue 14390, the redesign's S23) with the venue door on: the TEST account's trading account
    // as a TEST venue reports it (its value, free and used as margin, withdrawable, holdings and one open position).
    name: '/account/investing#venue-on',
    route: '/account/investing',
    answer: ({ procedure }) => {
      const asOf = '2026-11-28T12:00:00.000Z';
      const read = (value: unknown) => ({ status: 200, json: { venueId: 'test-venue', asOf, value } });
      // The person's own made TEST wallet: the trading wallet the page reads (useTradingAddress).
      if (procedure === 'embeddedWallet.status')
        return {
          status: 200,
          json: {
            result: {
              data: {
                provider: { id: 'test', displayName: 'TEST wallet provider', test: true, capabilities: { export: true, recovery: false } },
                wallet: {
                  address: '0x00000000000000000000000000000000000000A2',
                  providerWalletId: 'test-wallet-1',
                  provider: 'test',
                  idempotencyKey: 'wallet:embedded:test',
                  createdAt: asOf,
                  test: true,
                  holdsKey: false,
                },
                gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
              },
            },
          },
        };
      if (procedure === '/api/v1/venue/status')
        return {
          status: 200,
          json: {
            enabled: true,
            available: true,
            test: true,
            label: 'TEST',
            chainId: 84532,
            builder: null,
            venue: { id: 'test-venue', displayName: 'TEST venue', proofLevel: 'simulator' },
          },
        };
      if (procedure === '/api/v1/venue/account-summary')
        return read({
          asset: 'USDC',
          equity: '250',
          free: '190',
          usedMargin: '60',
          maintenanceMargin: '12',
          marginRatio: { known: true, value: '0.048' },
          withdrawable: '185',
          marginMode: 'cross',
          cross: {
            state: 'healthy',
            equity: '250',
            maintenanceMargin: '12',
            marginRatio: { known: true, value: '0.048' },
            liquidationEquity: '12',
            rule: 'TEST: the venue liquidates when equity falls to the maintenance margin.',
          },
        });
      if (procedure === '/api/v1/venue/balances') return read([{ asset: 'USDC', free: '190', locked: '60', total: '250' }]);
      if (procedure === '/api/v1/venue/positions')
        return read([
          {
            symbol: 'BTC-PERP',
            side: 'long',
            size: '0.01',
            entryPrice: '60000',
            markPrice: '60500',
            unrealisedPnl: '5',
            marginMode: 'cross',
            margin: '60',
            leverageBps: 100_000,
            liquidationPrice: { known: false },
          },
        ]);
      return null;
    },
  },
];

/** A part's recording file: its route with `/` as `__`, then `--<state>` (`bank__transfers--standing-order-revision-0`). */
export function fileOf(name: string) {
  const [route, state] = name.split('#') as [string, string | undefined];
  const base = route === '/' ? 'root' : route.slice(1).replaceAll('/', '__');
  return `${base}${state ? `--${state}` : ''}.html`;
}
