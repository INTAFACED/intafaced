import { decodeFunctionResult, encodeFunctionData, type Address, type Hex } from 'viem';
import { classifyChainError, ChainUnavailableError } from '../chain/availability.js';
import type { ProtocolChain } from '../chain/client.js';
import { isExecutionRevert } from '../chain/revert.js';
import { chainIdentityReader, type ChainIdentityReader } from '../chain/identity.js';
import type { OwnershipChain } from './ownership.js';

const ownableAbi = [{ type: 'function', name: 'owner', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] }] as const;
const erc1271Abi = [
  {
    type: 'function',
    name: 'isValidSignature',
    stateMutability: 'view',
    inputs: [
      { name: 'hash', type: 'bytes32' },
      { name: 'signature', type: 'bytes' },
    ],
    outputs: [{ type: 'bytes4' }],
  },
] as const;

const OWNER_READ_GAS = 100_000n;
const ERC1271_READ_GAS = 300_000n;

const contractSaidNo = (err: unknown): boolean => isExecutionRevert(err);

function decoded<T>(decode: () => T): T | null {
  try {
    return decode();
  } catch {
    return null;
  }
}

export function ownershipChain(chain: ProtocolChain, identity: ChainIdentityReader = chainIdentityReader(chain)): OwnershipChain {
  const rpc = chain.config.rpcUrl;
  return {
    chainId: chain.config.chainId,
    identity: () => identity({ fresh: true }),
    async owner(token: Address) {
      if (!(await chain.isDeployed(token)))
        throw new ChainUnavailableError(
          'protocol.contract_not_deployed',
          `${token} holds no contract code on chain ${chain.config.chainId}, so it has no owner to prove.`,
        );
      try {
        const blockNumber = await chain.client.getBlockNumber();
        const { data } = await chain.client.call({
          to: token,
          data: encodeFunctionData({ abi: ownableAbi, functionName: 'owner' }),
          gas: OWNER_READ_GAS,
          blockNumber,
        });
        const owner = data ? decoded(() => decodeFunctionResult({ abi: ownableAbi, functionName: 'owner', data })) : null;
        return !owner || /^0x0{40}$/i.test(owner) ? null : { owner, blockNumber };
      } catch (err) {
        if (contractSaidNo(err)) return null;
        throw classifyChainError(err, 'listing owner', rpc);
      }
    },
    async hasCode(account: Address, blockNumber: bigint) {
      try {
        const code = await chain.client.getCode({ address: account, blockNumber });
        return code !== undefined && code !== '0x';
      } catch (err) {
        throw classifyChainError(err, 'listing hasCode', rpc);
      }
    },
    async isValidSignature(account: Address, hash: Hex, signature: Hex, blockNumber: bigint) {
      try {
        const { data } = await chain.client.call({
          to: account,
          data: encodeFunctionData({ abi: erc1271Abi, functionName: 'isValidSignature', args: [hash, signature] }),
          gas: ERC1271_READ_GAS,
          blockNumber,
        });
        return data ? decoded(() => decodeFunctionResult({ abi: erc1271Abi, functionName: 'isValidSignature', data })) : null;
      } catch (err) {
        if (contractSaidNo(err)) return null;
        throw classifyChainError(err, 'listing isValidSignature', rpc);
      }
    },
  };
}
