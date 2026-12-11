import { createHash } from 'node:crypto';
import path from 'node:path';
import { profileEnvFor } from '../owner-settings.mjs';

export default ({ c, secrets, PORTS, P }) => ({
  name: 'dex',
  rust: true,
  env: () => {
    const env = {
      ...c('svc-dex', PORTS.dex),
      ...profileEnvFor('dex', 'dev'),
      DEX_ORDER_STORE_DIR: path.join(P.data, 'dex-orders'),
      DEX_AUTH_SECRET: `TEST-${createHash('sha256').update(`dex order session\0${secrets.internal}`).digest('hex')}`,
      INDEXER_URL: `http://127.0.0.1:${PORTS.indexer}`,
      MATCHING_URL: `http://127.0.0.1:${PORTS.matching}`,
    };
    delete env.INTERNAL_SERVICE_SECRET;
    return env;
  },
});
