import { PROTOCOL_AMM_PAIRS } from '@intafaced/contracts/protocol-amm-procedures';
import { PROTOCOL_ESCROW_BUILD, PROTOCOL_ESCROW_DEAL, PROTOCOL_PORTFOLIO_READ } from '@intafaced/contracts/protocol-chain-procedures';
import { type IndexerStatus, type ProtocolChainStatus, type ProtocolServiceHealth } from '@intafaced/contracts/protocol-blockers';
import type { ProtocolNetworksListOutput } from '@intafaced/contracts/protocol-networks';
import type { ProtocolRepresentationStatus } from '@intafaced/contracts/protocol-representation';
import {
  PROTOCOL_BUILD_SESSION_GRANT,
  PROTOCOL_BUILD_SESSION_REVOKE,
  PROTOCOL_CHAIN_STATUS,
  PROTOCOL_DEPLOYMENTS_LIST,
  PROTOCOL_PREDICT_ADDRESS,
  PROTOCOL_REPRESENTATION_ACCEPT,
  PROTOCOL_REPRESENTATION_STATUS,
  PROTOCOL_SESSIONS_LIST,
} from '@intafaced/contracts/protocol-procedures';
import type { ProtocolEscrowBuildInput } from '@intafaced/contracts/protocol-escrow';
import { type DexHealth, type DexQuote } from '@intafaced/contracts/dex-procedures';
import type { ApiClient } from '../../shared/api';

export type SessionGrantSpec = {
  key: string;
  validUntil: number;
  spendLimitWei: string;
  targets: string[];
  selectors: string[];
};
export type ChainStatus = ProtocolChainStatus;
export type ProtocolHealth = ProtocolServiceHealth;
export type { IndexerStatus };
export type { DexHealth, DexQuote };
export type NetworksList = ProtocolNetworksListOutput;
export type RepresentationStatus = ProtocolRepresentationStatus;

const isWalletCall = (call: { to: string; data: string }) => /^0x[0-9a-fA-F]{40}$/.test(call.to) && /^0x([0-9a-fA-F]{2})*$/.test(call.data);

export function createProtocolApi(api: ApiClient) {
  return {
    chainStatus: (signal?: AbortSignal) => api.call(PROTOCOL_CHAIN_STATUS, undefined, { signal }),
    sessionsList: (account: string, signal?: AbortSignal) => api.call(PROTOCOL_SESSIONS_LIST, { account }, { signal }),
    buildSessionGrant: (input: { account: string; spec: SessionGrantSpec }) =>
      api.call(PROTOCOL_BUILD_SESSION_GRANT, input, { accept: isWalletCall }),
    buildSessionRevoke: (input: { account: string; sessionKey: string }) =>
      api.call(PROTOCOL_BUILD_SESSION_REVOKE, input, { accept: isWalletCall }),
    predictAccount: (owner: string, signal?: AbortSignal) => api.call(PROTOCOL_PREDICT_ADDRESS, { owner }, { signal }),
    deploymentsList: (chainId: number, signal?: AbortSignal) => api.call(PROTOCOL_DEPLOYMENTS_LIST, { chainId }, { signal }),
    representationStatus: (address: string, signal?: AbortSignal) => api.call(PROTOCOL_REPRESENTATION_STATUS, { address }, { signal }),
    representationAccept: (input: { address: string; version: string; signature: string }) =>
      api.call(PROTOCOL_REPRESENTATION_ACCEPT, input),
    escrowDeal: (dealId: string, signal?: AbortSignal) => api.call(PROTOCOL_ESCROW_DEAL, { dealId }, { signal }),
    escrowBuild: (input: ProtocolEscrowBuildInput, signal?: AbortSignal) => api.call(PROTOCOL_ESCROW_BUILD, input, { signal }),
    ammPairs: (signal?: AbortSignal) => api.call(PROTOCOL_AMM_PAIRS, undefined, { signal }),
    portfolio: (address: string, signal?: AbortSignal) => api.call(PROTOCOL_PORTFOLIO_READ, { address }, { signal }),
  };
}
export type ProtocolApi = ReturnType<typeof createProtocolApi>;
