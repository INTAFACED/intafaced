import { createHmac } from 'node:crypto';
import { buildService } from '../test/support/global-setup.js';
import { localAccount } from '../test/support/local-chain.js';
import { startPostgres } from '@intafaced/feature-test-kit';
import { usdc, World } from '../test/support/world.js';

/**
 * Everything on this computer, to click through: a database, a network, the service, a server that prints the webhooks it gets, and a
 * pair of stand-in wallets in the pages. No other computer is asked. Ctrl+C stops all of it.
 *
 *   npm run local               the network is a pretend one in memory
 *   npm run local -- --anvil    a local chain with Circle's own USDC code and our real contract. Needs Foundry
 */
if (!process.argv.includes('--anvil')) process.env.PAYOUT_DESK_TEST_CHAIN = 'pretend';
const PORT = 4035;
const say = (text: string) => process.stdout.write(`${text}\n`);

say('Starting a database, a network and the service. This takes about half a minute.');
buildService();
const postgres = await startPostgres('payout-desk');
const world = await World.create(await postgres.database('payout_desk_local_test'), { blockSeconds: 2 });
let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await world.stop();
  await postgres.stop();
  process.exit(0);
};
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());

await world.chain.mint(localAccount(1).address, usdc(10_000));
const people = world.people(6);
await world.chain.block(people[5]!.address);

await world.start({
  env: {
    HTTP_PORT: String(PORT),
    APP_ENV: 'dev',
    PAYOUT_DESK_POLL_MS: '500',
    PAYOUT_DESK_TEST_WALLET_RPC: world.chain.url,
    PAYOUT_DESK_TWO_APPROVERS_FROM: '1000',
  },
});
world.firmServer.findSecret = async (name) => {
  const [row] = await world.sql<{ id: string }[]>`SELECT id FROM webhook_endpoints WHERE url = ${world.firmServer.url(name)}`;
  return row ? `whsec_${createHmac('sha256', world.serverSecret).update(`webhook:${row.id}`).digest('base64url')}` : '';
};
world.firmServer.onEvent = (e) => say(`  webhook  ${e.type}  "${e.data.payout?.title}"  signature ${e.signed ? 'good' : 'WRONG'}  ${e.id}`);

say(`
Ready.
  The desk           http://localhost:${PORT}/desk
  Webhook to add     ${world.firmServer.url('hooks')}

A list to paste. USDC refuses the last person here, so the desk will say so:

name,address,reference,amount
${people.map((p) => `${p.name},${p.address},${p.reference},${p.amount}`).join('\n')}

The test wallet holds 10000 test USDC. Webhooks appear below. Ctrl+C stops everything.
`);
