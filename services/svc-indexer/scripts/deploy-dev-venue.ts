import { assertSeedReceipt } from './seed-receipt.js';
import { deployDevVenue, devChainClients, devRpcUrl, marketWord, scaled } from './dev-venue.js';

const clients = devChainClients();
console.log(`Deploying DevVenue to ${devRpcUrl()} as ${clients.deployer} …`);

const venue = await deployDevVenue(clients);
const artifactAbi = venue.abi;
const account = clients.walletClient.account!;

const market = marketWord('ETH-USD');
const seed = await clients.walletClient.writeContract({
  address: venue.address,
  abi: artifactAbi,
  functionName: 'publishAll',
  args: [
    {
      market,
      side: 0,
      levelPrice: scaled('3000.5'),
      levelQuantity: scaled('2.25'),
      maker: clients.deployer,
      taker: clients.deployer,
      fillPrice: scaled('3000.5'),
      fillQuantity: scaled('0.5'),
      takerSide: 0,
      account: clients.deployer,
      size: scaled('0.5'),
      entryPrice: scaled('3000.5'),
    },
  ],
  account,
  chain: clients.walletClient.chain,
});
const seedReceipt = await clients.publicClient.waitForTransactionReceipt({ hash: seed });
assertSeedReceipt(seedReceipt);

console.log(`
DevVenue          ${venue.address}
deployment block  ${venue.deploymentBlock}
seeded market     ETH-USD  (one level, one fill, one position)

Point svc-indexer at it:

  INDEXER_RPC_URL=${devRpcUrl()}
  INDEXER_VENUE_ADDRESS=${venue.address}
  INDEXER_START_HEIGHT=${venue.deploymentBlock}

Then:  pnpm --filter @intafaced/svc-indexer dev
`);
