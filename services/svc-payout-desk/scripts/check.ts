import { createPublicClient, http, keccak256 } from 'viem';
import { PAYOUT_DESK } from '../src/chain/artifact.js';
import { CHAIN, FINGERPRINTS, ON_THE_NETWORK } from '../src/chain/network.js';

/**
 * Asks the network whether the contract there is still the one of this folder. It only reads: three questions.
 *
 *   PAYOUT_DESK_RPC_URL     the node
 */
const url = process.env.PAYOUT_DESK_RPC_URL;
const stop = (why: string): never => {
  process.stderr.write(`${why}\n`);
  process.exit(1);
};
if (!url) stop('payout_desk.node_unset: set PAYOUT_DESK_RPC_URL to the node to ask');
const client = createPublicClient({ chain: CHAIN, transport: http(url) });
const chainId = await client.getChainId();
if (chainId !== CHAIN.id) stop(`payout_desk.wrong_chain: this network is ${chainId}, and the contract is on ${CHAIN.id} (${CHAIN.name})`);
const code = await client.getCode({ address: ON_THE_NETWORK });
if (code === undefined) stop(`there is no contract at ${ON_THE_NETWORK}`);
const there = keccak256(code!);
if (code !== PAYOUT_DESK.runtimeCode || there !== FINGERPRINTS.runtime)
  stop(`payout_desk.contract_wrong: the code at ${ON_THE_NETWORK} is ${there}, and ours is ${keccak256(PAYOUT_DESK.runtimeCode)}`);
process.stdout.write(`${ON_THE_NETWORK} on ${CHAIN.name} is byte for byte the contract of this folder: ${there}\n`);
