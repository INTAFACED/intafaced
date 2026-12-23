import { SECOND_CHAIN_ID, SECOND_GATE_URL } from '../local-test-chain.mjs';
import { explorerWalletNetworks, userVenueKind } from '../local-test-venue.mjs';
import { loadProfile } from '../owner-settings.mjs';

function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/indexer.json.`);
  return entry.value;
}

export default ({ c, secrets, dbUrl, PORTS, UNUSED, testChain }) => ({
  name: 'indexer',
  env: () => {
    const chain = testChain?.() ?? null;
    return {
      ...c('svc-indexer', PORTS.indexer),
      DATABASE_URL: dbUrl('svc_indexer', secrets),
      INDEXER_CHAIN_ID: '84532',
      INDEXER_RPC_URL: chain ? chain.rpcUrl : UNUSED,
      INDEXER_VENUE_ADDRESS: chain ? chain.router : '0x0000000000000000000000000000000000000000',
      INDEXER_START_HEIGHT: testValue('INDEXER_START_HEIGHT'),
      INDEXER_FINALITY_DEPTH: testValue('INDEXER_FINALITY_DEPTH'),
      INDEXER_BATCH_SIZE: testValue('INDEXER_BATCH_SIZE'),
      INDEXER_POLL_INTERVAL_MS: '1000',
      INDEXER_EXPLORER_LIST_LIMIT: testValue('INDEXER_EXPLORER_LIST_LIMIT'),
      INDEXER_TX_DROP_WINDOW_SECONDS: testValue('INDEXER_TX_DROP_WINDOW_SECONDS'),
      ...(chain ? { INDEXER_POOL_FACTORY_ADDRESS: chain.factory } : {}),
      INDEXER_SEARCH_NETWORKS: chain ? JSON.stringify([{ chainId: SECOND_CHAIN_ID, rpcUrl: SECOND_GATE_URL }]) : '',
      INDEXER_WALLET_NETWORKS: explorerWalletNetworks(userVenueKind(process.env.LOCAL_STACK_USER_VENUE) ?? '', process.env),
    };
  },
});
