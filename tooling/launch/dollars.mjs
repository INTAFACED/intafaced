// Puts the dollars of a rehearsal on its own chain, and answers once they lie there.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { DOLLARS } from './rooms-settings.mjs';

const ROOT = new URL('../../', import.meta.url);
const { createPublicClient, createWalletClient, http: node } = createRequire(new URL('packages/venue-practice/package.json', ROOT))('viem');
const transport = node(process.env.CHAIN ?? 'http://chain:8545');
const client = createPublicClient({ transport });
for (let tries = 0; ; tries += 1)
  try {
    await client.getChainId();
    break;
  } catch (err) {
    if (tries > 100) throw err;
    await new Promise((done) => setTimeout(done, 500));
  }
if (!(await client.getCode({ address: DOLLARS }))) {
  const [account] = await client.request({ method: 'eth_accounts' });
  const { abi, bytecode } = JSON.parse(readFileSync(new URL('services/svc-protocol/contracts/out/TestToken.json', ROOT), 'utf8'));
  const wallet = createWalletClient({ transport, account });
  const hash = await wallet.deployContract({ chain: null, abi, bytecode, args: ['TEST USD Coin', 'USDC', 6] });
  const { contractAddress } = await client.waitForTransactionReceipt({ hash, pollingInterval: 100 });
  if (contractAddress.toLowerCase() !== DOLLARS) throw new Error(`the dollars lie at ${contractAddress}, and the rooms look at ${DOLLARS}`);
}
http.createServer((_req, res) => res.end('ok')).listen(7572);
