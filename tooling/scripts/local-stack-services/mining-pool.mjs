import { profileEnvFor } from '../owner-settings.mjs';

function miningPoolPublished() {
  const asked = process.env.LOCAL_STACK_MINING_POOL_PUBLISHED;
  if (asked === undefined) return true;
  if (asked === 'off') return false;
  throw new Error(`LOCAL_STACK_MINING_POOL_PUBLISHED is "${asked}"; leave it unset for the TEST values, or set it to off.`);
}

function miningPoolPow() {
  const asked = process.env.LOCAL_STACK_MINING_POOL_POW;
  if (asked === undefined) return true;
  if (asked === 'off') return false;
  throw new Error(`LOCAL_STACK_MINING_POOL_POW is "${asked}"; leave it unset for the TEST values, or set it to off.`);
}

/**
 * `LOCAL_STACK_MINING_POOL_PROBE_TARGET=127.0.0.1:<port>` on a restart points the pool's host and port at a local
 * listener a journey starts, so the reachability test's "Timed out" and "Not reached" are each produced on purpose
 * (J-more-catalogue-05 #3). Loopback only; unset keeps the TEST profile's documentation address.
 */
function miningPoolProbeTarget() {
  const asked = process.env.LOCAL_STACK_MINING_POOL_PROBE_TARGET;
  if (asked === undefined) return {};
  const match = /^127\.0\.0\.1:(\d{1,5})$/.exec(asked);
  const port = match ? Number(match[1]) : 0;
  if (port < 1 || port > 65535) {
    throw new Error(`LOCAL_STACK_MINING_POOL_PROBE_TARGET is "${asked}"; set it to 127.0.0.1:<port>, or leave it unset.`);
  }
  return { MINING_POOL_HOST: '127.0.0.1', MINING_POOL_PORT: String(port) };
}

const POW_KEYS = ['MINING_POW_DIMENSION', 'MINING_POW_TARGET_BITS', 'MINING_POW_TESTNET'];

function published() {
  if (!miningPoolPublished()) return {};
  const values = { ...profileEnvFor('mining-pool', 'dev'), ...miningPoolProbeTarget() };
  if (!miningPoolPow()) for (const key of POW_KEYS) delete values[key];
  return values;
}

export default ({ c, secrets, dbUrl, urlOf, PORTS }) => ({
  name: 'mining-pool',
  entry: 'server.js',
  env: () => ({
    ...c('svc-mining-pool', PORTS['mining-pool']),
    DATABASE_URL: dbUrl('svc_mining_pool', secrets),
    LEDGER_URL: urlOf('ledger'),
    ...published(),
  }),
});
