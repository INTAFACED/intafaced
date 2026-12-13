import type { Address, PublicClient } from 'viem';
import type { ProtocolPoolFees } from '@intafaced/contracts';
import {
  FEE_SHARE_TOTAL_BPS,
  PROTOCOL_FEE_POLICY_FIELDS,
  PROTOCOL_FEE_POLICY_UNSET,
  PROTOCOL_NOT_FACTORY_POOL,
} from '@intafaced/contracts/protocol-fees';
import { TRPCError } from '@intafaced/contracts/trpc';
import { PROTOCOL_AMM_POOL_FEES, PROTOCOL_AMM_REQUEST_PROTOCOL_FEE } from '@intafaced/contracts/protocol-amm-procedures';
import { mountProtocolRecord } from '../record-mount.js';
import { chainRefusal, classifyChainError, isZeroAddress } from '../chain/availability.js';
import { factoryAbi, poolAbi } from './abi.js';

export interface PoolFeesChain {
  headBlock(): Promise<bigint>;
  poolFields(
    pool: Address,
    blockNumber: bigint,
  ): Promise<{ token0: Address; token1: Address; feeBps: number; version?: 'v1' | 'v2' } | null>;
  factoryPool(factory: Address, token0: Address, token1: Address, feeBps: number, blockNumber: bigint): Promise<Address>;
}

const V2_MARKER_ABI = [
  { type: 'function', name: 'MAX_FEE_BPS', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint16' }] },
] as const;

const NOT_AN_ANSWER = new Set(['ContractFunctionRevertedError', 'ContractFunctionZeroDataError', 'AbiDecodingZeroDataError']);
function notAnAnswer(err: unknown): boolean {
  for (let link: unknown = err, depth = 0; link && depth < 8; link = (link as { cause?: unknown }).cause, depth++) {
    if (NOT_AN_ANSWER.has(String((link as { name?: unknown }).name))) return true;
  }
  return false;
}

export function poolFeesChain(client: () => PublicClient, rpcUrl: () => string, headBlock: () => Promise<bigint>): PoolFeesChain {
  return {
    headBlock,
    async poolFields(pool, blockNumber) {
      try {
        const [token0, token1, feeBps] = await Promise.all([
          client().readContract({ address: pool, abi: poolAbi, functionName: 'token0', blockNumber }),
          client().readContract({ address: pool, abi: poolAbi, functionName: 'token1', blockNumber }),
          client().readContract({ address: pool, abi: poolAbi, functionName: 'feeBps', blockNumber }),
        ]);
        const version = await client()
          .readContract({ address: pool, abi: V2_MARKER_ABI, functionName: 'MAX_FEE_BPS', blockNumber })
          .then(
            () => 'v2' as const,
            (markerErr: unknown) => {
              if (notAnAnswer(markerErr)) return 'v1' as const;
              throw classifyChainError(markerErr, 'poolFields', rpcUrl());
            },
          );
        return { token0, token1, feeBps: Number(feeBps), version };
      } catch (err) {
        if (!notAnAnswer(err)) throw classifyChainError(err, 'poolFields', rpcUrl());
        const code = await client()
          .getCode({ address: pool, blockNumber })
          .catch((codeErr: unknown) => {
            throw classifyChainError(codeErr, 'poolFields', rpcUrl());
          });
        if (!code || code === '0x')
          throw chainRefusal(
            'protocol.contract_not_deployed',
            rpcUrl(),
            err,
            `poolFields: ${pool} holds no contract code at block ${blockNumber}, so nothing is said about its fees.`,
          );
        return null;
      }
    },
    async factoryPool(factory, token0, token1, feeBps, blockNumber) {
      try {
        return await client().readContract({
          address: factory,
          abi: factoryAbi,
          functionName: 'getPool',
          args: [token0, token1, feeBps],
          blockNumber,
        });
      } catch (err) {
        throw classifyChainError(err, 'factoryPool', rpcUrl());
      }
    },
  };
}

async function readPoolFees(chain: PoolFeesChain, factory: Address, pool: Address): Promise<ProtocolPoolFees> {
  const blockNumber = await chain.headBlock();
  const fields = await chain.poolFields(pool, blockNumber);
  const listed = fields ? await chain.factoryPool(factory, fields.token0, fields.token1, fields.feeBps, blockNumber) : null;
  if (!fields || !listed || listed.toLowerCase() !== pool.toLowerCase()) {
    throw new TRPCError({
      code: 'NOT_FOUND',
      message: `${PROTOCOL_NOT_FACTORY_POOL}: ${pool} is not a pool the configured factory created, so nothing is said about its fees.`,
    });
  }
  const shares = [{ to: 'liquidity_providers' as const, bps: FEE_SHARE_TOTAL_BPS }];
  return {
    pool: pool.toLowerCase(),
    factory: factory.toLowerCase(),
    feeBps: fields.feeBps,
    shares,
    thirdShare: shares.some((share) => share.to !== 'liquidity_providers' && share.bps > 0),
    contract: fields.version === 'v2' ? 'LiquidityPool v2' : 'ConstantProductPool v1',
    blockNumber: blockNumber.toString(),
  };
}

export interface PoolFeesRouterDeps {
  chain: PoolFeesChain;
  factory: () => Address;
  toTrpcError: (err: unknown) => TRPCError;
}

export function createPoolFeesProcedures(deps: PoolFeesRouterDeps) {
  return {
    poolFees: mountProtocolRecord(PROTOCOL_AMM_POOL_FEES, async ({ input }) => {
      const factory = deps.factory();
      if (isZeroAddress(factory))
        throw new TRPCError({
          code: 'PRECONDITION_FAILED',
          message: 'protocol.amm_factory_unset: AMM factory is not configured (PROTOCOL_AMM_FACTORY_ADDRESS).',
        });
      try {
        return await readPoolFees(deps.chain, factory, input.pool as Address);
      } catch (err) {
        throw deps.toTrpcError(err);
      }
    }),

    requestProtocolFee: mountProtocolRecord(PROTOCOL_AMM_REQUEST_PROTOCOL_FEE, () => {
      throw new TRPCError({
        code: 'PRECONDITION_FAILED',
        message:
          `${PROTOCOL_FEE_POLICY_UNSET}: the protocol fee policy is not set. The owner has not published ` +
          `${PROTOCOL_FEE_POLICY_FIELDS.join(', ')}; a protocol fee would also need new contracts, and the existing pools take no protocol fee.`,
      });
    }),
  };
}
