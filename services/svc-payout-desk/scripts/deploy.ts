import { readFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, formatEther, http, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { PAYOUT_DESK } from '../src/chain/artifact.js';
import { Chain } from '../src/chain/chain.js';
import { CHAIN, EXPLORER, TOKEN } from '../src/chain/network.js';

/**
 * Puts the payout contract on the chain and checks it there. Without `--yes` it only says what it would do.
 *
 * It was run once: see `ON_THE_NETWORK` in src/chain/network.ts. Every other time needs the owner's yes. The contract has no owner and cannot be
 * changed or removed.
 *
 *   PAYOUT_DESK_DEPLOY_RPC_URL     the node
 *   PAYOUT_DESK_DEPLOY_KEY_FILE    a JSON file outside the repository, with the key in the field "deployer"
 */
const say = (text: string) => process.stdout.write(`${text}\n`);
const stop = (why: string): never => {
  process.stderr.write(`${why}\n`);
  process.exit(1);
};
const url = process.env.PAYOUT_DESK_DEPLOY_RPC_URL ?? stop('payout_desk.deploy_rpc_unset: set PAYOUT_DESK_DEPLOY_RPC_URL');
const file = process.env.PAYOUT_DESK_DEPLOY_KEY_FILE ?? stop('payout_desk.deploy_key_unset: set PAYOUT_DESK_DEPLOY_KEY_FILE');
let key: unknown;
try {
  key = (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>).deployer;
} catch {
  stop('payout_desk.key_file_unreadable: the file named by PAYOUT_DESK_DEPLOY_KEY_FILE is missing or not JSON');
}
if (typeof key !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(key)) stop('payout_desk.deploy_key_invalid: the file has no key in "deployer"');
const account = privateKeyToAccount(key as Hex);

const reader = createPublicClient({ chain: CHAIN, transport: http(url) });
const chainId = await reader.getChainId();
if (chainId !== CHAIN.id) stop(`payout_desk.wrong_chain: this network is ${chainId}; only ${CHAIN.id} (${CHAIN.name}) is allowed`);
if ((await reader.getCode({ address: TOKEN })) === undefined) stop(`payout_desk.token_missing: no contract at ${TOKEN}`);

const [gas, price, balance] = await Promise.all([
  reader.estimateGas({ account, data: PAYOUT_DESK.creationCode }),
  reader.getGasPrice(),
  reader.getBalance({ address: account.address }),
]);
const cost = gas * price * 2n;
say(`Network   ${CHAIN.name}`);
say(`From      ${account.address}, holds ${formatEther(balance)} ETH`);
say(`Cost      about ${formatEther(gas * price)} ETH`);
if (balance < cost) stop(`payout_desk.deployer_out_of_gas: it needs ${formatEther(cost)} ETH to be safe`);
if (!process.argv.includes('--yes')) {
  say('Nothing was sent. Run it again with --yes to put the contract on this network.');
  process.exit(0);
}

const hash = await createWalletClient({ account, chain: CHAIN, transport: http(url) }).sendTransaction({ data: PAYOUT_DESK.creationCode });
say(`Sent      ${EXPLORER}/tx/${hash}`);
const receipt = await reader.waitForTransactionReceipt({ hash });
const contract = receipt.status === 'success' ? receipt.contractAddress : null;
if (!contract) stop('payout_desk.deploy_failed: the transaction failed');
// The same check the service makes when it starts: the exact code, the token, its signing domain and message.
await new Chain(url, 200, { contract: contract!.toLowerCase() as Hex }).checkAtBoot();
say(`Checked   the code on the chain is exactly this version's`);
say(`Set       PAYOUT_DESK_CONTRACT=${contract}`);
