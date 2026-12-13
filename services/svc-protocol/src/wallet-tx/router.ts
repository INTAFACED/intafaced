import type { Address } from 'viem';
import {
  CLAIM_LINK_NOT_FOUND,
  FEE_BUMP_UNSET,
  FEE_CEILING_UNSET,
  CLAIM_ESCROW_UNSET,
  TX_NOT_FOUND,
  TX_NOT_YOURS,
} from '@intafaced/contracts/protocol-wallet-tx';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import {
  PROTOCOL_CLAIM_LINK_CONFIG,
  PROTOCOL_CLAIM_LINK_GET,
  PROTOCOL_CLAIM_LINK_LIST,
  PROTOCOL_TX_BUILD_REPLACEMENT,
} from '@intafaced/contracts/protocol-chain-procedures';
import { protocolRefusal } from '../refusal.js';
import { claimLinkConfig, getClaimLink, listClaimLinks, requireEscrow, WalletTxRefusal, type ClaimChain } from './claim-link.js';
import { buildReplacement, type ReplacementChain, type ReplacementSetting } from './replacement.js';

export interface WalletTxDeps {
  chain: () => ClaimChain & ReplacementChain;
  claimEscrow: () => Address | null;
  replacement: () => ReplacementSetting;
  toTrpcError: (err: unknown) => TRPCError;
}

const TRPC_CODE: Record<string, TRPCError['code']> = {
  [CLAIM_ESCROW_UNSET]: 'PRECONDITION_FAILED',
  [FEE_BUMP_UNSET]: 'PRECONDITION_FAILED',
  [FEE_CEILING_UNSET]: 'PRECONDITION_FAILED',
  [CLAIM_LINK_NOT_FOUND]: 'NOT_FOUND',
  [TX_NOT_FOUND]: 'NOT_FOUND',
  [TX_NOT_YOURS]: 'FORBIDDEN',
};

export function createWalletTxRouters(deps: WalletTxDeps) {
  const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof WalletTxRefusal)
        throw new TRPCError({ code: TRPC_CODE[err.code] ?? 'CONFLICT', message: err.message, cause: err });
      throw deps.toTrpcError(err);
    }
  };
  return {
    claimLink: router({
      config: mountRecord(
        PROTOCOL_CLAIM_LINK_CONFIG,
        () => guard(async () => claimLinkConfig(deps.chain(), requireEscrow(deps.claimEscrow()))),
        protocolRefusal,
      ),
      get: mountRecord(
        PROTOCOL_CLAIM_LINK_GET,
        ({ input }) => guard(async () => getClaimLink(deps.chain(), requireEscrow(deps.claimEscrow()), input.id as Address)),
        protocolRefusal,
      ),
      list: mountRecord(
        PROTOCOL_CLAIM_LINK_LIST,
        ({ input }) => guard(async () => listClaimLinks(deps.chain(), requireEscrow(deps.claimEscrow()), input.sender as Address)),
        protocolRefusal,
      ),
    }),
    tx: router({
      buildReplacement: mountRecord(
        PROTOCOL_TX_BUILD_REPLACEMENT,
        ({ input }) => guard(async () => buildReplacement(deps.chain(), deps.replacement(), input)),
        protocolRefusal,
      ),
    }),
  };
}
