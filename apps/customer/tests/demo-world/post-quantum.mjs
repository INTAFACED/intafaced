const PQ = '0x7a3f9c2e0000000000000000000000000b41d19c';
const WAITED = '0x41d0000000000000000000000000000000007e2c';
const WAITING = '0x9f2c0000000000000000000000000000000041ab';
const TRADING_KEY = '0x5e1c0000000000000000000000000000000a9b31';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const ok = (data) => ({ status: 200, json: { result: { data } } });
const at = (now, ago) => new Date(now - ago).toISOString();
const seconds = (ms) => String(Math.floor(ms / 1000));

export function postQuantumAnswer(url, method, { signedIn, now }) {
  if (!signedIn || method !== 'GET') return null;
  switch (url.pathname) {
    case '/api/protocol/trpc/pqAccount.status':
      return ok({
        available: true,
        account: { address: PQ, mainKey: `0x${'1'.repeat(64)}`, backupKey: `0x${'2'.repeat(64)}`, chainId: 998 },
      });
    case '/api/protocol/trpc/pqAccount.withdrawalAddresses':
      return ok({
        account: PQ,
        delaySeconds: '86400',
        dayLimit: '500',
        leftToday: '480',
        evmBalance: '0',
        addresses: [
          { address: WAITED, usableAt: seconds(now - 3 * DAY) },
          { address: WAITING, usableAt: seconds(now + 14 * HOUR) },
        ],
      });
  }
  if (url.searchParams.get('owner')?.toLowerCase() !== PQ) return null;
  const read = (value) => ({ status: 200, json: { venueId: 'test-venue', asOf: at(now, 0), value } });
  switch (url.pathname) {
    case '/api/v1/venue/balances':
      return read([{ asset: 'USDC', free: '78', locked: '0', total: '78' }]);
    case '/api/v1/venue/arrivals':
      return read([
        { arrivalId: 'TEST-in-1', kind: 'transfer_in', asset: 'USDC', amount: '99', accountFee: '1', arrivedAt: at(now, 8 * DAY) },
      ]);
    case '/api/v1/venue/departures':
      return read([
        {
          departureId: 'TEST-out-1',
          kind: 'transfer_out',
          asset: 'USDC',
          amount: '20',
          destination: WAITED,
          leftAt: at(now, 2 * HOUR),
          accountFee: '1',
        },
      ]);
    case '/api/v1/venue/agents':
      return read([{ address: TRADING_KEY, name: 'pq-trading', validUntil: at(now, -6 * HOUR) }]);
  }
  return null;
}
