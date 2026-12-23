import { profileEnvFor } from '../owner-settings.mjs';

export default ({ c, secrets, dbUrl, urlOf, PORTS }) => ({
  name: 'mining-pool',
  entry: 'server.js',
  env: () => ({
    ...c('svc-mining-pool', PORTS['mining-pool']),
    DATABASE_URL: dbUrl('svc_mining_pool', secrets),
    LEDGER_URL: urlOf('ledger'),
    ...profileEnvFor('mining-pool', 'dev'),
  }),
});
