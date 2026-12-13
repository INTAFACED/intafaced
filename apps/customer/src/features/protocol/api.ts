import { INDEXER_STATUS } from '@intafaced/contracts/indexer-procedures';
import type { ProtocolVenueBuildInput } from '@intafaced/contracts/protocol-venue-funds';
import {
  PROTOCOL_AMM_ALLOWANCES,
  PROTOCOL_AMM_BUILD_REVOKE,
  PROTOCOL_AMM_BUILD_SWAP_EXACT_IN,
  PROTOCOL_AMM_CHECK_APPROVAL,
  PROTOCOL_AMM_FEE_LEVELS,
  PROTOCOL_AMM_FEE_QUOTE,
  PROTOCOL_AMM_FEE_TOKENS,
  PROTOCOL_AMM_PAIRS,
  PROTOCOL_AMM_PREPARE_FEE_SWAP,
  PROTOCOL_AMM_PRICES,
  PROTOCOL_AMM_QUOTE_FROM_POOL,
  PROTOCOL_AMM_RELAY_FEE_SWAP,
  PROTOCOL_AMM_ROUTES,
  PROTOCOL_AMM_SWAP_SETTINGS,
} from '@intafaced/contracts/protocol-amm-procedures';
import {
  PROTOCOL_CLAIM_LINK_CONFIG,
  PROTOCOL_CLAIM_LINK_GET,
  PROTOCOL_CLAIM_LINK_LIST,
  PROTOCOL_CONTRACT_BUILD_WRITE,
  PROTOCOL_CONTRACT_INSPECT,
  PROTOCOL_CONTRACT_READ,
  PROTOCOL_ESCROW_BUILD,
  PROTOCOL_ESCROW_DEAL,
  PROTOCOL_LENDING_POSITION,
  PROTOCOL_PORTFOLIO_READ,
  PROTOCOL_TOKENS_BRIEF,
  PROTOCOL_TOKENS_LEADERBOARD,
  PROTOCOL_TOKENS_LIST,
  PROTOCOL_TOKENS_PAGE,
  PROTOCOL_TX_BUILD_REPLACEMENT,
  PROTOCOL_VENUE_ASSET_LINK_REVIEW,
  PROTOCOL_VENUE_BALANCES,
  PROTOCOL_VENUE_BUILD_DEPOSIT,
  PROTOCOL_VENUE_BUILD_WITHDRAW,
  PROTOCOL_VENUE_READS,
} from '@intafaced/contracts/protocol-chain-procedures';
import type { ProtocolAddressReportInput } from '@intafaced/contracts/protocol-address-risk';
import { PROTOCOL_ADDRESS_REPORTS_SUBMIT, PROTOCOL_ADDRESS_RISK_READ } from '@intafaced/contracts/protocol-wallet-procedures';
import {
  type IndexerStatus,
  type ProtocolAuditStatus,
  type ProtocolChainStatus,
  type ProtocolServiceHealth,
} from '@intafaced/contracts/protocol-blockers';
import type { ProtocolDeploymentsOutput, ProtocolNetworksListOutput } from '@intafaced/contracts/protocol-networks';
import type { ProtocolRepresentationStatus } from '@intafaced/contracts/protocol-representation';
import {
  PROTOCOL_AUDIT_PRODUCTS,
  PROTOCOL_AUDIT_STATUS,
  PROTOCOL_BUILD_REVOKE_ALL_SESSIONS,
  PROTOCOL_BUILD_SESSION_GRANT,
  PROTOCOL_BUILD_SESSION_REVOKE,
  PROTOCOL_CAPABILITIES,
  PROTOCOL_CHAIN_STATUS,
  PROTOCOL_DEPLOYMENTS_LIST,
  PROTOCOL_HEALTH,
  PROTOCOL_NETWORKS_LIST,
  PROTOCOL_PREDICT_ADDRESS,
  PROTOCOL_REPRESENTATION_ACCEPT,
  PROTOCOL_REPRESENTATION_STATUS,
  PROTOCOL_SESSIONS_LIST,
} from '@intafaced/contracts/protocol-procedures';
import { type ProtocolFeeSwapSubmitInput } from '@intafaced/contracts/protocol-swap';
import type { TokenWindowId } from '@intafaced/contracts/protocol-tokens';
import type { ProtocolReplacementInput } from '@intafaced/contracts/protocol-wallet-tx';
import type { ProtocolEscrowBuildInput } from '@intafaced/contracts/protocol-escrow';
import { DEX_HEALTH, DEX_QUOTE, type DexHealth, type DexQuote } from '@intafaced/contracts/dex-procedures';
import type { ApiClient } from '../../shared/api';

export type SessionGrantSpec = {
  key: string;
  validUntil: number;
  spendLimitWei: string;
  targets: string[];
  selectors: string[];
};
export type ChainStatus = ProtocolChainStatus;
export type AuditStatus = ProtocolAuditStatus;
export type ProtocolHealth = ProtocolServiceHealth;
export type { IndexerStatus };
export type { DexHealth, DexQuote };
export type NetworksList = ProtocolNetworksListOutput;
export type Deployments = ProtocolDeploymentsOutput;
export type RepresentationStatus = ProtocolRepresentationStatus;

const isWalletCall = (call: { to: string; data: string }) => /^0x[0-9a-fA-F]{40}$/.test(call.to) && /^0x([0-9a-fA-F]{2})*$/.test(call.data);

export function createProtocolApi(api: ApiClient) {
  return {
    chainStatus: (signal?: AbortSignal) => api.call(PROTOCOL_CHAIN_STATUS, undefined, { signal }),
    auditStatus: (signal?: AbortSignal) => api.call(PROTOCOL_AUDIT_STATUS, undefined, { signal }),
    addressRisk: (address: string, signal?: AbortSignal) => api.call(PROTOCOL_ADDRESS_RISK_READ, { address }, { signal }),
    reportAddress: (input: ProtocolAddressReportInput) => api.call(PROTOCOL_ADDRESS_REPORTS_SUBMIT, input),
    sessionsList: (account: string, signal?: AbortSignal) => api.call(PROTOCOL_SESSIONS_LIST, { account }, { signal }),
    buildSessionGrant: (input: { account: string; spec: SessionGrantSpec }) =>
      api.call(PROTOCOL_BUILD_SESSION_GRANT, input, { accept: isWalletCall }),
    buildSessionRevoke: (input: { account: string; sessionKey: string }) =>
      api.call(PROTOCOL_BUILD_SESSION_REVOKE, input, { accept: isWalletCall }),
    buildRevokeAllSessions: (input: { account: string }) => api.call(PROTOCOL_BUILD_REVOKE_ALL_SESSIONS, input, { accept: isWalletCall }),
    predictAccount: (owner: string, signal?: AbortSignal) => api.call(PROTOCOL_PREDICT_ADDRESS, { owner }, { signal }),
    auditProducts: (signal?: AbortSignal) => api.call(PROTOCOL_AUDIT_PRODUCTS, undefined, { signal }),
    health: (signal?: AbortSignal) => api.call(PROTOCOL_HEALTH, undefined, { signal }),
    indexerStatus: (signal?: AbortSignal) => api.call(INDEXER_STATUS, undefined, { signal }),
    dexHealth: (signal?: AbortSignal) => api.call(DEX_HEALTH, undefined, { signal }),
    contractInspect: (address: string, signal?: AbortSignal) => api.call(PROTOCOL_CONTRACT_INSPECT, { address }, { signal }),
    contractRead: (input: { address: string; signature: string; args: string[] }) => api.call(PROTOCOL_CONTRACT_READ, input),
    contractBuildWrite: (input: { address: string; signature: string; args: string[]; value?: string }) =>
      api.call(PROTOCOL_CONTRACT_BUILD_WRITE, input),
    networksList: (signal?: AbortSignal) => api.call(PROTOCOL_NETWORKS_LIST, undefined, { signal }),
    deploymentsList: (chainId: number, signal?: AbortSignal) => api.call(PROTOCOL_DEPLOYMENTS_LIST, { chainId }, { signal }),
    capabilities: (chainId: number, signal?: AbortSignal) => api.call(PROTOCOL_CAPABILITIES, { chainId }, { signal }),
    representationStatus: (address: string, signal?: AbortSignal) => api.call(PROTOCOL_REPRESENTATION_STATUS, { address }, { signal }),
    representationAccept: (input: { address: string; version: string; signature: string }) =>
      api.call(PROTOCOL_REPRESENTATION_ACCEPT, input),
    venueBalances: (account: string, signal?: AbortSignal) => api.call(PROTOCOL_VENUE_BALANCES, { account }, { signal }),
    venueBuildDeposit: (input: ProtocolVenueBuildInput) => api.call(PROTOCOL_VENUE_BUILD_DEPOSIT, input),
    venueBuildWithdraw: (input: ProtocolVenueBuildInput) => api.call(PROTOCOL_VENUE_BUILD_WITHDRAW, input),
    assetLinkReview: (token: string) => api.call(PROTOCOL_VENUE_ASSET_LINK_REVIEW, { token }),
    venueReads: (signal?: AbortSignal) => api.call(PROTOCOL_VENUE_READS, undefined, { signal }),
    escrowDeal: (dealId: string, signal?: AbortSignal) => api.call(PROTOCOL_ESCROW_DEAL, { dealId }, { signal }),
    escrowBuild: (input: ProtocolEscrowBuildInput, signal?: AbortSignal) => api.call(PROTOCOL_ESCROW_BUILD, input, { signal }),
    claimLinkConfig: (signal?: AbortSignal) => api.call(PROTOCOL_CLAIM_LINK_CONFIG, undefined, { signal }),
    claimLinkGet: (id: string, signal?: AbortSignal) => api.call(PROTOCOL_CLAIM_LINK_GET, { id }, { signal }),
    claimLinkList: (sender: string, signal?: AbortSignal) => api.call(PROTOCOL_CLAIM_LINK_LIST, { sender }, { signal }),
    buildReplacement: (input: ProtocolReplacementInput, signal?: AbortSignal) => api.call(PROTOCOL_TX_BUILD_REPLACEMENT, input, { signal }),
    ammPairs: (signal?: AbortSignal) => api.call(PROTOCOL_AMM_PAIRS, undefined, { signal }),
    portfolio: (address: string, signal?: AbortSignal) => api.call(PROTOCOL_PORTFOLIO_READ, { address }, { signal }),
    lendingPosition: (account: string, signal?: AbortSignal) => api.call(PROTOCOL_LENDING_POSITION, { account }, { signal }),
    tokenPrices: (signal?: AbortSignal) => api.call(PROTOCOL_AMM_PRICES, undefined, { signal }),
    tokensList: (window: TokenWindowId, signal?: AbortSignal) => api.call(PROTOCOL_TOKENS_LIST, { window }, { signal }),
    tokenPage: (address: string, signal?: AbortSignal) => api.call(PROTOCOL_TOKENS_PAGE, { address }, { signal }),
    tokensLeaderboard: (signal?: AbortSignal) => api.call(PROTOCOL_TOKENS_LEADERBOARD, undefined, { signal }),
    tokensBrief: (signal?: AbortSignal) => api.call(PROTOCOL_TOKENS_BRIEF, undefined, { signal }),
    swapSettings: (signal?: AbortSignal) => api.call(PROTOCOL_AMM_SWAP_SETTINGS, undefined, { signal }),
    poolQuote: (input: { pool: string; tokenIn: string; amountIn: string }, signal?: AbortSignal) =>
      api.call(PROTOCOL_AMM_QUOTE_FROM_POOL, input, { signal }),
    routes: (input: { tokenIn: string; tokenOut: string; amountIn: string; exclude: readonly string[] }, signal?: AbortSignal) =>
      api.call(PROTOCOL_AMM_ROUTES, { ...input, exclude: [...input.exclude] }, { signal }),
    checkApproval: (input: { owner: string; token: string; spender: string; amount: string }, signal?: AbortSignal) =>
      api.call(PROTOCOL_AMM_CHECK_APPROVAL, input, { signal }),
    buildSwap: (input: { pool: string; tokenIn: string; amountIn: string; minAmountOut: string; to: string }, signal?: AbortSignal) =>
      api.call(PROTOCOL_AMM_BUILD_SWAP_EXACT_IN, input, { signal }),
    feeLevels: (signal?: AbortSignal) => api.call(PROTOCOL_AMM_FEE_LEVELS, undefined, { signal }),
    feeTokens: (signal?: AbortSignal) => api.call(PROTOCOL_AMM_FEE_TOKENS, undefined, { signal }),
    feeQuote: (input: { feeToken: string; maxFeePerGasWei: string }, signal?: AbortSignal) =>
      api.call(PROTOCOL_AMM_FEE_QUOTE, input, { signal }),
    prepareFeeSwap: (
      input: {
        owner: string;
        pool: string;
        tokenIn: string;
        amountIn: string;
        minAmountOut: string;
        feeToken: string;
        maxFeePerGasWei: string;
      },
      signal?: AbortSignal,
    ) => api.call(PROTOCOL_AMM_PREPARE_FEE_SWAP, input, { signal }),
    relayFeeSwap: (input: ProtocolFeeSwapSubmitInput) => api.call(PROTOCOL_AMM_RELAY_FEE_SWAP, input),
    allowances: (owner: string, signal?: AbortSignal) => api.call(PROTOCOL_AMM_ALLOWANCES, { owner }, { signal }),
    buildRevoke: (input: { token: string; spender: string }, signal?: AbortSignal) =>
      api.call(PROTOCOL_AMM_BUILD_REVOKE, input, { signal }),
    dexQuote: (input: { symbol: string; side: 'buy' | 'sell'; qty: string }, signal?: AbortSignal) =>
      api.call(DEX_QUOTE, input, { signal }),
  };
}
export type ProtocolApi = ReturnType<typeof createProtocolApi>;
