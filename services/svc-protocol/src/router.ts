import { z } from 'zod';
import { getAddress as toChecksum } from 'viem';
import type { Address, Hex } from 'viem';
import type { BlockerSource } from '@intafaced/contracts';
import { protocolBlockersRead } from '@intafaced/contracts/protocol-blockers';
import { PRICE_SETTINGS_UNSET, SWAP_SETTINGS_UNSET } from '@intafaced/contracts/protocol-swap';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import {
  PROTOCOL_AMM_PAIRS,
  PROTOCOL_AMM_PRICES,
  PROTOCOL_AMM_SWAP_SETTINGS,
  PROTOCOL_AMM_FEE_LEVELS,
  PROTOCOL_AMM_FEE_TOKENS,
  PROTOCOL_AMM_FEE_QUOTE,
  PROTOCOL_AMM_PREPARE_FEE_SWAP,
  PROTOCOL_AMM_RELAY_FEE_SWAP,
  PROTOCOL_AMM_ALLOWANCES,
  PROTOCOL_AMM_ROUTES,
  PROTOCOL_AMM_QUOTE_FROM_POOL,
  PROTOCOL_AMM_BUILD_SWAP_EXACT_IN,
  PROTOCOL_AMM_CHECK_APPROVAL,
  PROTOCOL_AMM_BUILD_REVOKE,
} from '@intafaced/contracts/protocol-amm-procedures';
import { computeAccountAddress, AddressDerivationError } from './accounts/address.js';
import { createLiquidityProcedures } from './liquidity/procedures.js';
import type { ProtocolChain } from './chain/client.js';
import { ChainUnavailableError, CHAIN_PUBLIC_TEXT, classifyChainError, isZeroAddress } from './chain/availability.js';
import { GasPercentilesUnsetError, type GasPercentileSetting } from './chain/gas-price.js';
import { chainIdentityReader, type ChainIdentityReader } from './chain/identity.js';
import type { SessionRelay } from './session/relay.js';
import { createSessionSpec, FORBIDDEN_SELECTORS, sessionSpecFromWire, SessionScopeError } from './session/spec.js';
import { AmmMathError } from './amm/math.js';
import { freshPoolQuote, PoolTokenError } from './amm/pool-quote.js';
import { pairsReader } from './amm/pairs.js';
import { listAllowances } from './amm/allowances.js';
import { blockBalances, routeOptions } from './amm/routes.js';
import { feeLevels, requireFeeCapWei, SwapFeeError } from './amm/fee-levels.js';
import {
  feeRefusal,
  planFeeSwap,
  quoteFee,
  readFeeTokens,
  relayFeeSwap,
  requireFeeRelay,
  type FeeRelayChain,
  type FeeRelaySetting,
} from './amm/fee-relay.js';
import { priceTokens, type PriceSetting } from './amm/prices.js';
import { createTokensRouter } from './amm/tokens-router.js';
import { createPqAccountRouter } from './pq-account/router.js';
import type { RelaySendStore } from './pq-account/relay-cap.js';
import type { PqAccountSetting } from './pq-account/pq-account.js';
import { createPortfolioRouter } from './amm/portfolio-router.js';
import { portfolioChain } from './amm/portfolio.js';
import { contractChain, createContractSourceRouter, type ContractChain } from './contract-source/router.js';
import { createBridgeRouter } from './bridge/router.js';
import { bridgeProviderFromEnv } from './bridge/provider.js';
import { bridgeRoutesLoader } from './bridge/routes.js';
import type { BridgeTransferStore } from './bridge/transfers.js';
import { createVenueFundsRouter } from './venue/router.js';
import { createLendingRouter } from './lending/position.js';
import { createWalletTxRouters } from './wallet-tx/router.js';
import { createEscrowRouter } from './escrow/router.js';
import type { ReplacementSetting } from './wallet-tx/replacement.js';
import { createPoolFeesProcedures, poolFeesChain } from './amm/pool-fees.js';
import { createSwapV2Procedures, type SwapV2Setting } from './amm/swap-v2.js';
import { tokenLogsChain } from './amm/token-reader.js';
import { assertMinAmountOut, requireSwapSlippageBps, SwapSlippageError } from './amm/slippage.js';
import { MAX_UINT256, buildRevoke, buildSwapExactIn, planApproval } from './amm/build.js';
import { loadInternalSmartAccountsPackage } from './audit/pipeline.js';
import { loadProductAudits } from './audit/products.js';
import {
  createAddressReportsRouter,
  createAddressRiskRouter,
  createComplianceRouter,
  type AddressRiskDeps,
  type ComplianceDeps,
} from './address-risk/router.js';
import type { AddressRiskStore } from './address-risk/risk.js';
import { requireRoutable, TokenBlockedError } from './address-risk/trust-desk.js';
import { listSessions } from './session/list.js';
import { protocolHealthHonesty } from './health-honesty.js';
import { mountProtocolRecord } from './record-mount.js';
import {
  PROTOCOL_AUDIT_PRODUCTS,
  PROTOCOL_AUDIT_STATUS,
  PROTOCOL_BLOCKERS,
  PROTOCOL_BUILD_REVOKE_ALL_SESSIONS,
  PROTOCOL_BUILD_SESSION_GRANT,
  PROTOCOL_BUILD_SESSION_REVOKE,
  PROTOCOL_CAPABILITIES,
  PROTOCOL_CHAIN_STATUS,
  PROTOCOL_DEPLOYMENTS_LIST,
  PROTOCOL_GAS_PRICE,
  PROTOCOL_HEALTH,
  PROTOCOL_LISTING_OWNERSHIP_CHALLENGE,
  PROTOCOL_LISTING_VERIFY_OWNERSHIP,
  PROTOCOL_NETWORKS_LIST,
  PROTOCOL_PREDICT_ADDRESS,
  PROTOCOL_REPRESENTATION_ACCEPT,
  PROTOCOL_REPRESENTATION_STATUS,
  PROTOCOL_SESSIONS_LIST,
} from '@intafaced/contracts/protocol-procedures';
import { noPeers, type Peers } from './blockers/peers.js';
import { deploymentsFor, loadNetworkRegistry } from './networks/registry.js';
import {
  acceptRepresentation,
  REPRESENTATION_SIGNATURE_NOT_OWNER,
  REPRESENTATION_UNSET,
  RepresentationRefusedError,
  representationStatus,
  type RepresentationSetting,
  type RepresentationStore,
} from './representation/representation.js';
import {
  createAddressBookRouter,
  createWalletSessionRouter,
  unwiredAddressBookStore,
  type AddressBookDeps,
} from './address-book/router.js';
import { createVenueWalletRouter, unwiredVenueConnectionStore } from './venue-wallet/router.js';
import type { VenueConnectionDeps } from './venue-wallet/connection.js';
import {
  createEmbeddedWalletRouter,
  paidSignatureDeps,
  unwiredEmbeddedWalletStore,
  type EmbeddedWalletRouterDeps,
} from './embedded-wallet/router.js';
import { spendPaidSignature } from './embedded-wallet/paid-signatures.js';
import { unwiredTestGiftStore, type TestGiftStore } from './test-gift/gift.js';
import { createTestGiftRouter } from './test-gift/router.js';
import {
  issueChallenge,
  LISTING_CHALLENGE_TTL_UNSET,
  LISTING_NONCE_UNKNOWN,
  LISTING_NOT_OWNER,
  LISTING_OWNER_UNKNOWN,
  ListingRefusedError,
  verifyOwnership,
  type ListingStore,
  type OwnershipChain,
} from './listing/ownership.js';
import { ownershipChain } from './listing/ownership-chain.js';

function parseApprovalAmount(text: string): bigint {
  const amount = BigInt(text);
  if (amount > MAX_UINT256) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'protocol.approval_amount_invalid: that amount does not fit a token balance.' });
  }
  return amount;
}

function requireApprovalTargets(token: Address, spender: Address): void {
  if (isZeroAddress(token) || isZeroAddress(spender)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'protocol.approval_target_zero: the token and the spender must be real addresses.',
    });
  }
}

function requireAccountFactoryConfigured(factory: string, implementation: string): void {
  if (isZeroAddress(factory) || isZeroAddress(implementation)) {
    throw new TRPCError({
      code: 'PRECONDITION_FAILED',
      message: 'Smart account factory/implementation is not configured (PROTOCOL_FACTORY_ADDRESS / PROTOCOL_IMPLEMENTATION_ADDRESS).',
    });
  }
}

function toTrpcError(err: unknown): TRPCError {
  if (err instanceof TRPCError) return err;
  if (err instanceof TokenBlockedError) return new TRPCError({ code: 'FORBIDDEN', message: err.message, cause: err });
  if (err instanceof RepresentationRefusedError) {
    const code =
      err.code === REPRESENTATION_UNSET
        ? 'PRECONDITION_FAILED'
        : err.code === REPRESENTATION_SIGNATURE_NOT_OWNER
          ? 'FORBIDDEN'
          : 'CONFLICT';
    return new TRPCError({ code, message: err.message, cause: err });
  }
  if (err instanceof ListingRefusedError) {
    const code =
      err.code === LISTING_CHALLENGE_TTL_UNSET || err.code === LISTING_OWNER_UNKNOWN
        ? 'PRECONDITION_FAILED'
        : err.code === LISTING_NOT_OWNER
          ? 'FORBIDDEN'
          : err.code === LISTING_NONCE_UNKNOWN
            ? 'NOT_FOUND'
            : 'CONFLICT';
    return new TRPCError({ code, message: err.message, cause: err });
  }
  if (err instanceof ChainUnavailableError) {
    const customer = /:\/\/|\bSOCKET\b/.test(err.message) ? CHAIN_PUBLIC_TEXT[err.code] : err.message;
    return new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: `${err.code}: ${customer}`, cause: err });
  }
  if (err instanceof SessionScopeError) {
    return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
  }
  if (err instanceof AddressDerivationError) {
    return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
  }
  if (err instanceof AmmMathError) {
    return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
  }
  if (err instanceof GasPercentilesUnsetError) {
    return new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
  }
  if (err instanceof SwapSlippageError) {
    const code = err.code === 'protocol.swap_slippage_unset' ? 'PRECONDITION_FAILED' : 'BAD_REQUEST';
    return new TRPCError({ code, message: err.message, cause: err });
  }
  if (err instanceof PoolTokenError) {
    return new TRPCError({ code: 'BAD_REQUEST', message: err.message, cause: err });
  }
  if (err instanceof SwapFeeError) {
    return new TRPCError({ code: 'PRECONDITION_FAILED', message: err.message, cause: err });
  }
  return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Protocol request failed', cause: err });
}

async function postJson(url: string, body: unknown): Promise<{ status: number; body: unknown }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

export interface ProtocolRouterDeps {
  chain: ProtocolChain;
  chainIdentity?: ChainIdentityReader;
  relay: SessionRelay;
  relayEnabled: () => boolean;
  ammFactoryAddress: () => Address;
  liquidityRouter?: () => Address | null;
  feeTiers?: () => number[] | null;
  swapSlippageBps: () => number | null;
  swapV2?: () => SwapV2Setting | null;
  permitLifetimeCapSeconds?: () => number | null;
  swapQuoteTtlSeconds?: () => number | null;
  swapConfirmations?: () => number | null;
  swapFeeCapWei?: () => bigint | null;
  swapPaymasterAddress?: () => string | null;
  feeRelay?: () => FeeRelaySetting | null;
  claimEscrow?: () => Address | null;
  p2pEscrow?: () => { escrow: Address | null; judge: Address | null; mainnet: boolean };
  venue?: () => Address | null;
  bridgeTransfers?: BridgeTransferStore;
  lendingMarket?: () => Address | null;
  replacement?: () => ReplacementSetting;
  postRelay?: (url: string, body: unknown) => Promise<{ status: number; body: unknown }>;
  priceSetting?: () => PriceSetting | null;
  tokensQuoteToken?: () => Address | null;
  peers?: Peers;
  probeTimeoutMs?: () => number | undefined;
  gasPercentiles?: () => GasPercentileSetting | null;
  now?: () => Date;
  loadNetworks?: () => ReturnType<typeof loadNetworkRegistry>;
  listing?: {
    store: ListingStore;
    ttlSeconds: () => number | null;
    chain?: OwnershipChain;
    now?: () => Date;
  };
  representation?: {
    store: RepresentationStore;
    setting: () => RepresentationSetting | null;
  };
  addressBook?: Omit<AddressBookDeps, 'chainId'>;
  addressRisk?: Omit<AddressRiskDeps, 'chainId'>;
  compliance?: Omit<ComplianceDeps, 'chainId' | 'now' | 'trustDesk'> & { trustDesk?: ComplianceDeps['trustDesk'] };
  venueWallet?: Omit<VenueConnectionDeps, 'chainId'> & { chainId?: VenueConnectionDeps['chainId'] };
  embeddedWallet?: EmbeddedWalletRouterDeps;
  testGifts?: TestGiftStore;
  pqAccount?: () => PqAccountSetting | null;
  pqRelaySends?: RelaySendStore;
}

const unwiredRelaySendStore: RelaySendStore = {
  take: () => Promise.reject(new Error('post-quantum relayer send store is not wired')),
};

const unwiredAddressRiskStore: AddressRiskStore = {
  labels: () => Promise.reject(new Error('address risk store is not wired')),
  openReportCount: () => Promise.reject(new Error('address risk store is not wired')),
  insertReport: () => Promise.reject(new Error('address risk store is not wired')),
  tokenStanding: () => Promise.reject(new Error('address risk store is not wired')),
};

const unwiredComplianceStore: ComplianceDeps['store'] = {
  queue: () => Promise.reject(new Error('compliance store is not wired')),
  ask: () => Promise.reject(new Error('compliance store is not wired')),
  approve: () => Promise.reject(new Error('compliance store is not wired')),
};
const notWired = () => Promise.reject(new Error('trust desk store is not wired'));
const unwiredTrustDeskStore: ComplianceDeps['trustDesk'] = {
  tiers: notWired,
  askTier: notWired,
  approveTier: notWired,
  removeTier: notWired,
  checklists: notWired,
  openChecklist: notWired,
  approveChecklist: notWired,
  nameTags: notWired,
  requestNameTag: notWired,
  approveNameTag: notWired,
  blocklist: notWired,
  addToBlocklist: notWired,
  blockedAmong: notWired,
};

const unwiredRepresentationStore: RepresentationStore = {
  find: async () => null,
  put: async () => {
    throw new Error('representation store is not wired');
  },
};

export function createProtocolRouter(deps: ProtocolRouterDeps) {
  const { chain, relay } = deps;
  const readPairs = pairsReader(chain);
  let ownership: OwnershipChain | null = null;
  const chainIdentity: ChainIdentityReader = deps.chainIdentity ?? chainIdentityReader(chain);
  const listingChain = (): OwnershipChain => (ownership ??= deps.listing?.chain ?? ownershipChain(chain, chainIdentity));
  const routeBalances = blockBalances(chain);
  const routable = (tokens: readonly string[]) =>
    requireRoutable(deps.compliance?.trustDesk ?? unwiredTrustDeskStore, chain.config.chainId, tokens);
  let contracts: ContractChain | null = null;
  const feeChain = (): FeeRelayChain => chain.client as unknown as FeeRelayChain;
  const feeRelayError = (err: unknown): TRPCError =>
    err instanceof TRPCError || err instanceof SwapFeeError || err instanceof SwapSlippageError || err instanceof PoolTokenError
      ? toTrpcError(err)
      : toTrpcError(classifyChainError(err, 'amm.feeRelay', chain.config.rpcUrl));
  const requireFactoryPool = async (pool: Address) => {
    const factory = deps.ammFactoryAddress();
    if (isZeroAddress(factory))
      throw new TRPCError({
        code: 'PRECONDITION_FAILED',
        message: 'protocol.amm_factory_unset: AMM factory is not configured (PROTOCOL_AMM_FACTORY_ADDRESS).',
      });
    const listed = (await readPairs(factory)).pools.some((entry) => entry.pool.toLowerCase() === pool.toLowerCase());
    if (!listed)
      throw feeRefusal(
        'BAD_REQUEST',
        'protocol.fee_swap_pool_unlisted',
        `${pool} is not a pool the network's factory lists; a fee-token swap uses listed pools only.`,
      );
  };
  const withinFeeCap = (maxFee: bigint): bigint => {
    const cap = requireFeeCapWei(deps.swapFeeCapWei?.());
    if (maxFee > cap)
      throw feeRefusal('BAD_REQUEST', 'protocol.swap_fee_over_cap', `${maxFee} wei per gas is above the owner's fee cap of ${cap}.`);
    return maxFee;
  };

  let blockTime: { block: string; at: Promise<Date> } | null = null;
  const timeOfBlock = (block: string): Promise<Date> => {
    if (blockTime?.block !== block) {
      const at = chain.blockTimestamp(BigInt(block));
      blockTime = { block, at };
      at.catch(() => {
        if (blockTime?.at === at) blockTime = null;
      });
    }
    return blockTime!.at;
  };
  const peers = deps.peers ?? noPeers;
  const addressBookDeps: AddressBookDeps = {
    chainId: () => chain.config.chainId,
    ...(deps.addressBook ?? {
      store: unwiredAddressBookStore,
      session: () => null,
      maxContacts: () => undefined,
      maxGroups: () => undefined,
    }),
  };

  const venueWalletDeps: VenueConnectionDeps = {
    ...(deps.venueWallet ?? {
      store: unwiredVenueConnectionStore,
      session: () => null,
      ttlSeconds: () => null,
      sanctions: () => null,
    }),
    chainId: deps.venueWallet?.chainId ?? (() => chain.config.chainId),
  };

  const embeddedWalletDeps = deps.embeddedWallet;
  const venueWalletRouterDeps = embeddedWalletDeps
    ? {
        ...venueWalletDeps,
        spend: (input: Parameters<typeof spendPaidSignature>[1]) => spendPaidSignature(paidSignatureDeps(embeddedWalletDeps), input),
        embedded: embeddedWalletDeps.store,
      }
    : venueWalletDeps;

  const addressRiskDeps: AddressRiskDeps = {
    chainId: () => chain.config.chainId,
    ...(deps.addressRisk ?? { store: unwiredAddressRiskStore, screeningLoaded: () => false }),
  };

  return router({
    health: mountProtocolRecord(PROTOCOL_HEALTH, () =>
      protocolHealthHonesty({
        relayEnabled: deps.relayEnabled(),
        factoryConfigured: !isZeroAddress(chain.config.factory) && !isZeroAddress(chain.config.implementation),
      }),
    ),

    auditStatus: mountProtocolRecord(PROTOCOL_AUDIT_STATUS, () => loadInternalSmartAccountsPackage()),

    auditProducts: mountProtocolRecord(PROTOCOL_AUDIT_PRODUCTS, () => loadProductAudits()),

    chainStatus: mountProtocolRecord(PROTOCOL_CHAIN_STATUS, async () => {
      const status = await chain.status();
      return {
        ...status,
        usable: status.reachable && status.suiteDeployed,
        launchUsable: status.reachable && status.tokenFactoryDeployed,
      };
    }),

    gasPrice: mountProtocolRecord(PROTOCOL_GAS_PRICE, async () => {
      try {
        const setting = deps.gasPercentiles?.() ?? null;
        if (!setting) throw new GasPercentilesUnsetError();
        return await chain.gasPrice(setting, deps.now?.() ?? new Date());
      } catch (err) {
        throw toTrpcError(err);
      }
    }),

    blockers: mountProtocolRecord(PROTOCOL_BLOCKERS, async ({ input, ctx }) => {
      const region = typeof ctx.region === 'string' ? ctx.region : undefined;
      const settle = async <T>(read: () => Promise<T> | T, reason: string): Promise<BlockerSource<T>> => {
        try {
          return { status: 'ok', data: await read() };
        } catch {
          return { status: 'down', reason: 'unreachable', message: reason };
        }
      };
      const [chainSource, audit, indexer, dex] = await Promise.all([
        settle(async () => {
          const status = await chain.status();
          return {
            ...status,
            usable: status.reachable && status.suiteDeployed,
            launchUsable: status.reachable && status.tokenFactoryDeployed,
          };
        }, 'The network could not be checked.'),
        settle(() => loadInternalSmartAccountsPackage(), 'The audit record could not be read.'),
        peers.indexer(region),
        peers.dex(region),
      ]);
      const refusedBy = input.plannedSelector ? FORBIDDEN_SELECTORS.get(input.plannedSelector.toLowerCase() as Hex) : undefined;
      return protocolBlockersRead(
        {
          chain: chainSource,
          audit,
          indexer,
          dex,
          health: {
            status: 'ok',
            data: {
              relayEnabled: deps.relayEnabled(),
              factoryConfigured: !isZeroAddress(chain.config.factory) && !isZeroAddress(chain.config.implementation),
            },
          },
          sessionPolicy: refusedBy ? { refusedBy: refusedBy.slice(0, refusedBy.indexOf('(')) } : null,
        },
        new Date().toISOString(),
      );
    }),

    networks: router({
      list: mountProtocolRecord(PROTOCOL_NETWORKS_LIST, () => {
        try {
          return { networks: (deps.loadNetworks ?? loadNetworkRegistry)() };
        } catch (err) {
          throw new TRPCError({
            code: 'SERVICE_UNAVAILABLE',
            message:
              err instanceof Error && 'code' in err ? String((err as { code: unknown }).code) : 'protocol.network_registry_unavailable',
            cause: err,
          });
        }
      }),
    }),

    deployments: router({
      list: mountProtocolRecord(PROTOCOL_DEPLOYMENTS_LIST, ({ input }) => {
        let found;
        try {
          found = deploymentsFor(input.chainId);
        } catch (err) {
          throw new TRPCError({ code: 'SERVICE_UNAVAILABLE', message: 'protocol.deployments_unavailable', cause: err });
        }
        if (!found) {
          throw new TRPCError({
            code: 'NOT_FOUND',
            message: `protocol.deployments_unknown_chain: no deployment is recorded for chain ${input.chainId}.`,
          });
        }
        return found;
      }),
    }),

    capabilities: mountProtocolRecord(PROTOCOL_CAPABILITIES, async ({ input }) => {
      if (input.chainId !== chain.config.chainId) {
        return {
          chainId: input.chainId,
          probed: false,
          pendingTag: null,
          bundlerReachable: null,
          paymasterFunded: null,
          preconfirmations: 'unknown' as const,
        };
      }
      const probe = await chain.probeCapabilities(deps.probeTimeoutMs?.());
      return {
        chainId: input.chainId,
        probed: true,
        ...probe,
        preconfirmations: probe.pendingTag === null ? ('unknown' as const) : ('not_offered' as const),
      };
    }),

    predictAddress: mountProtocolRecord(PROTOCOL_PREDICT_ADDRESS, async ({ input }) => {
      requireAccountFactoryConfigured(chain.config.factory, chain.config.implementation);
      try {
        const address = computeAccountAddress({
          factory: chain.config.factory,
          implementation: chain.config.implementation,
          owner: toChecksum(input.owner),
          userSalt: input.userSalt as Hex,
        });
        return {
          address,
          chainId: chain.config.chainId,
          factory: chain.config.factory,
          implementation: chain.config.implementation,
          deployed: await chain.isDeployed(address),
        };
      } catch (err) {
        throw toTrpcError(err);
      }
    }),

    buildSessionGrant: mountProtocolRecord(PROTOCOL_BUILD_SESSION_GRANT, ({ input }) => {
      try {
        const account = toChecksum(input.account);
        const spec = createSessionSpec(sessionSpecFromWire(input.spec), {
          account,
          now: Math.floor((deps.now?.() ?? new Date()).getTime() / 1000),
        });
        const call = relay.buildSessionGrant(account, spec);
        return {
          to: call.to,
          data: call.data,
          value: call.value.toString(),
          summary: call.summary,
          specHash: call.specHash,
          validUntil: spec.validUntil,
        };
      } catch (err) {
        throw toTrpcError(err);
      }
    }),

    buildSessionRevoke: mountProtocolRecord(PROTOCOL_BUILD_SESSION_REVOKE, ({ input }) => {
      const call = relay.buildSessionRevoke(toChecksum(input.account), toChecksum(input.sessionKey));
      return { to: call.to, data: call.data, value: call.value.toString(), summary: call.summary };
    }),

    buildRevokeAllSessions: mountProtocolRecord(PROTOCOL_BUILD_REVOKE_ALL_SESSIONS, ({ input }) => {
      const call = relay.buildRevokeAllSessions(toChecksum(input.account));
      return { to: call.to, data: call.data, value: call.value.toString(), summary: call.summary };
    }),

    listing: router({
      ownershipChallenge: mountProtocolRecord(PROTOCOL_LISTING_OWNERSHIP_CHALLENGE, async ({ input }) => {
        try {
          const l = deps.listing;
          if (!l) throw new ListingRefusedError(LISTING_CHALLENGE_TTL_UNSET, 'Ownership proofs are not wired on this service.');
          const now = l.now?.() ?? new Date();
          const c = await issueChallenge(l.store, listingChain(), l.ttlSeconds(), input.token as Address, now);
          return {
            nonce: c.nonce,
            token: c.token,
            chainId: c.chainId,
            message: c.message,
            issuedAt: c.issuedAt.toISOString(),
            expiresAt: c.expiresAt.toISOString(),
          };
        } catch (err) {
          throw toTrpcError(err);
        }
      }),
      verifyOwnership: mountProtocolRecord(PROTOCOL_LISTING_VERIFY_OWNERSHIP, async ({ input }) => {
        try {
          const l = deps.listing;
          if (!l) throw new ListingRefusedError(LISTING_CHALLENGE_TTL_UNSET, 'Ownership proofs are not wired on this service.');
          const proof = await verifyOwnership(
            l.store,
            listingChain(),
            { nonce: input.nonce, signature: input.signature as Hex },
            l.now?.() ?? new Date(),
          );
          return {
            token: proof.token,
            signer: proof.signer,
            blockNumber: proof.blockNumber.toString(),
            verifiedAt: proof.verifiedAt.toISOString(),
          };
        } catch (err) {
          throw toTrpcError(err);
        }
      }),
    }),

    representation: router({
      status: mountProtocolRecord(PROTOCOL_REPRESENTATION_STATUS, async ({ input }) => {
        try {
          const r = deps.representation;
          const status = await representationStatus(
            r?.store ?? unwiredRepresentationStore,
            r?.setting() ?? null,
            chain.config.chainId,
            input.address as Address,
          );
          return { ...status, acceptedAt: status.acceptedAt?.toISOString() ?? null };
        } catch (err) {
          throw toTrpcError(err);
        }
      }),
      accept: mountProtocolRecord(PROTOCOL_REPRESENTATION_ACCEPT, async ({ input }) => {
        try {
          const r = deps.representation;
          const record = await acceptRepresentation(r?.store ?? unwiredRepresentationStore, r?.setting() ?? null, chain.config.chainId, {
            address: input.address as Address,
            version: input.version,
            signature: input.signature as Hex,
          });
          return { address: record.address, version: record.version, acceptedAt: record.acceptedAt.toISOString() };
        } catch (err) {
          throw toTrpcError(err);
        }
      }),
    }),

    walletSession: createWalletSessionRouter(addressBookDeps),
    addressBook: createAddressBookRouter(addressBookDeps),
    addressRisk: createAddressRiskRouter(addressRiskDeps),
    addressReports: createAddressReportsRouter(addressRiskDeps),
    compliance: createComplianceRouter({
      chainId: () => chain.config.chainId,
      store: deps.compliance?.store ?? unwiredComplianceStore,
      trustDesk: deps.compliance?.trustDesk ?? unwiredTrustDeskStore,
      now: () => new Date(),
    }),
    venueWallet: createVenueWalletRouter(venueWalletRouterDeps),
    embeddedWallet: createEmbeddedWalletRouter(
      deps.embeddedWallet ?? {
        store: unwiredEmbeddedWalletStore,
        setting: () => ({ kind: 'unset' }),
      },
    ),
    testGift: createTestGiftRouter({ store: deps.testGifts ?? unwiredTestGiftStore }),
    pqAccount: createPqAccountRouter({
      chain: () => chain.client,
      chainId: () => chain.config.chainId,
      rpcUrl: () => chain.config.rpcUrl,
      setting: () => deps.pqAccount?.() ?? null,
      wallets: embeddedWalletDeps?.store ?? unwiredEmbeddedWalletStore,
      spend: async (input) => (embeddedWalletDeps ? spendPaidSignature(paidSignatureDeps(embeddedWalletDeps), input) : undefined),
      post: deps.postRelay ?? postJson,
      relaySends: deps.pqRelaySends ?? unwiredRelaySendStore,
      toTrpcError,
    }),

    sessions: router({
      list: mountProtocolRecord(PROTOCOL_SESSIONS_LIST, async ({ input }) => {
        try {
          return await listSessions(chain.client, { account: input.account, chainId: chain.config.chainId });
        } catch (err) {
          throw toTrpcError(err instanceof z.ZodError ? err : classifyChainError(err, 'sessions.list', chain.config.rpcUrl));
        }
      }),
    }),

    ...createWalletTxRouters({
      chain: () => chain.client,
      claimEscrow: () => deps.claimEscrow?.() ?? null,
      replacement: () => deps.replacement?.() ?? { bumpBps: null, ceilingWei: null },
      toTrpcError,
    }),

    escrow: createEscrowRouter({
      chain: () => chain.client,
      setting: () => ({ chainId: chain.config.chainId, ...(deps.p2pEscrow?.() ?? { escrow: null, judge: null, mainnet: true }) }),
      toTrpcError,
    }),

    venue: createVenueFundsRouter({
      chain: () => chain.client,
      venue: () => deps.venue?.() ?? null,
      directApproveReverts: (token, owner, spender, amount) => chain.directApproveReverts(token, owner, spender, amount),
      toTrpcError,
    }),

    lending: createLendingRouter({
      chain: () => chain.client,
      market: () => deps.lendingMarket?.() ?? null,
      toTrpcError,
    }),

    contract: createContractSourceRouter({ chain: () => (contracts ??= contractChain(chain)), toTrpcError }),

    bridge: createBridgeRouter({
      loadRoutes: bridgeRoutesLoader(),
      provider: (() => {
        const provider = bridgeProviderFromEnv();
        return () => provider;
      })(),
      store: deps.bridgeTransfers,
    }),

    tokens: createTokensRouter({
      chain: tokenLogsChain(
        chain,
        () => chain.client,
        () => chain.config.rpcUrl,
      ),
      factory: () => deps.ammFactoryAddress(),
      quoteToken: () => deps.tokensQuoteToken?.() ?? null,
      toTrpcError,
    }),

    portfolio: createPortfolioRouter({
      chain: portfolioChain(
        tokenLogsChain(
          chain,
          () => chain.client,
          () => chain.config.rpcUrl,
        ),
        () => chain.client,
        () => chain.config.rpcUrl,
      ),
      factory: () => deps.ammFactoryAddress(),
      priceSetting: () => deps.priceSetting?.() ?? null,
      toTrpcError,
    }),

    amm: router({
      ...createLiquidityProcedures({
        client: () => chain.client,
        rpcUrl: () => chain.config.rpcUrl,
        factory: () => deps.ammFactoryAddress(),
        router: () => deps.liquidityRouter?.() ?? null,
        feeTiers: () => deps.feeTiers?.() ?? null,
        quoteTtlSeconds: () => deps.swapQuoteTtlSeconds?.() ?? null,
        slippageBps: () => deps.swapSlippageBps(),
        readPairs: (factory) => readPairs(factory),
        toTrpcError,
      }),
      ...createPoolFeesProcedures({
        chain: poolFeesChain(
          () => chain.client,
          () => chain.config.rpcUrl,
          () => chain.headBlock(),
        ),
        factory: () => deps.ammFactoryAddress(),
        toTrpcError,
      }),
      ...createSwapV2Procedures({
        client: () => chain.client,
        chainId: () => chain.config.chainId,
        setting: () => deps.swapV2?.() ?? null,
        permitLifetimeCapSeconds: () => deps.permitLifetimeCapSeconds?.() ?? null,
        slippageCeilingBps: () => requireSwapSlippageBps(deps.swapSlippageBps()),
        routable,
        pairs: async () => {
          const factory = deps.ammFactoryAddress();
          if (isZeroAddress(factory))
            throw new TRPCError({
              code: 'PRECONDITION_FAILED',
              message: 'protocol.amm_factory_unset: AMM factory is not configured (PROTOCOL_AMM_FACTORY_ADDRESS).',
            });
          return readPairs(factory);
        },
        toTrpcError: (err) =>
          err instanceof TRPCError || err instanceof SwapSlippageError || err instanceof TokenBlockedError
            ? toTrpcError(err)
            : toTrpcError(classifyChainError(err, 'amm.v2', chain.config.rpcUrl)),
      }),

      pairs: mountProtocolRecord(PROTOCOL_AMM_PAIRS, async () => {
        const factory = deps.ammFactoryAddress();
        if (isZeroAddress(factory))
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message: 'protocol.amm_factory_unset: AMM factory is not configured (PROTOCOL_AMM_FACTORY_ADDRESS).',
          });
        try {
          return await readPairs(factory);
        } catch (err) {
          throw toTrpcError(err);
        }
      }),

      prices: mountProtocolRecord(PROTOCOL_AMM_PRICES, async () => {
        const setting = deps.priceSetting?.() ?? null;
        if (!setting)
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message: `${PRICE_SETTINGS_UNSET}: PROTOCOL_PRICE_USD_TOKENS and PROTOCOL_PRICE_MIN_RESERVE_USD are owner settings; refuse rather than invent a reference or a minimum.`,
          });
        const factory = deps.ammFactoryAddress();
        if (isZeroAddress(factory))
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message: 'protocol.amm_factory_unset: AMM factory is not configured (PROTOCOL_AMM_FACTORY_ADDRESS).',
          });
        try {
          const pairs = await readPairs(factory);
          const asOf = await timeOfBlock(pairs.blockNumber);
          return { blockNumber: pairs.blockNumber, asOf: asOf.toISOString(), prices: priceTokens(pairs, setting) };
        } catch (err) {
          throw toTrpcError(err);
        }
      }),

      swapSettings: mountProtocolRecord(PROTOCOL_AMM_SWAP_SETTINGS, () => {
        try {
          const slippageCeilingBps = requireSwapSlippageBps(deps.swapSlippageBps());
          const quoteTtlSeconds = deps.swapQuoteTtlSeconds?.() ?? null;
          const confirmations = deps.swapConfirmations?.() ?? null;
          if (quoteTtlSeconds === null || confirmations === null)
            throw new TRPCError({
              code: 'PRECONDITION_FAILED',
              message: `${SWAP_SETTINGS_UNSET}: PROTOCOL_SWAP_QUOTE_TTL_SECONDS and PROTOCOL_SWAP_CONFIRMATIONS are owner settings; refuse rather than invent them.`,
            });
          return { slippageCeilingBps, quoteTtlSeconds, confirmations };
        } catch (err) {
          throw err instanceof TRPCError ? err : toTrpcError(err);
        }
      }),

      feeLevels: mountProtocolRecord(PROTOCOL_AMM_FEE_LEVELS, async () => {
        try {
          const cap = requireFeeCapWei(deps.swapFeeCapWei?.());
          const setting = deps.gasPercentiles?.() ?? null;
          if (!setting) throw new GasPercentilesUnsetError();
          const paymaster = deps.swapPaymasterAddress?.() ?? null;
          const [quote, sponsored] = await Promise.all([
            chain.gasPrice(setting, deps.now?.() ?? new Date()),
            paymaster && !isZeroAddress(paymaster) ? chain.paymasterFunded(toChecksum(paymaster)) : Promise.resolve(false),
          ]);
          return feeLevels(quote, cap, sponsored);
        } catch (err) {
          throw toTrpcError(err);
        }
      }),

      feeTokens: mountProtocolRecord(PROTOCOL_AMM_FEE_TOKENS, async () => {
        const setting = requireFeeRelay(deps.feeRelay?.());
        try {
          return await readFeeTokens(feeChain(), setting);
        } catch (err) {
          throw feeRelayError(err);
        }
      }),

      feeQuote: mountProtocolRecord(PROTOCOL_AMM_FEE_QUOTE, async ({ input }) => {
        const setting = requireFeeRelay(deps.feeRelay?.());
        try {
          const maxFee = withinFeeCap(BigInt(input.maxFeePerGasWei));
          return await quoteFee(feeChain(), setting, toChecksum(input.feeToken), maxFee);
        } catch (err) {
          throw feeRelayError(err);
        }
      }),

      prepareFeeSwap: mountProtocolRecord(PROTOCOL_AMM_PREPARE_FEE_SWAP, async ({ input }) => {
        const setting = requireFeeRelay(deps.feeRelay?.());
        try {
          const slippageBps = requireSwapSlippageBps(deps.swapSlippageBps());
          const lifetime = deps.swapQuoteTtlSeconds?.() ?? null;
          if (lifetime === null)
            throw new TRPCError({
              code: 'PRECONDITION_FAILED',
              message: `${SWAP_SETTINGS_UNSET}: PROTOCOL_SWAP_QUOTE_TTL_SECONDS is an owner setting; refuse rather than invent how long a signed order lives.`,
            });
          const maxFee = withinFeeCap(BigInt(input.maxFeePerGasWei));
          const pool = toChecksum(input.pool);
          const tokenIn = toChecksum(input.tokenIn);
          const amountIn = BigInt(input.amountIn);
          const minAmountOut = BigInt(input.minAmountOut);
          await requireFactoryPool(pool);
          const quoted = await freshPoolQuote(chain, pool, tokenIn, amountIn);
          assertMinAmountOut(minAmountOut, quoted.amountOut, slippageBps);
          return await planFeeSwap(
            feeChain(),
            setting,
            chain.config.chainId,
            { owner: toChecksum(input.owner), pool, tokenIn, amountIn, minAmountOut, feeToken: toChecksum(input.feeToken) },
            maxFee,
            lifetime,
          );
        } catch (err) {
          throw feeRelayError(err);
        }
      }),

      relayFeeSwap: mountProtocolRecord(PROTOCOL_AMM_RELAY_FEE_SWAP, async ({ input }) => {
        const setting = requireFeeRelay(deps.feeRelay?.());
        try {
          const cap = requireFeeCapWei(deps.swapFeeCapWei?.());
          const slippageBps = requireSwapSlippageBps(deps.swapSlippageBps());
          const pool = input.order.pool as Address;
          await requireFactoryPool(pool);
          const quoted = await freshPoolQuote(chain, pool, toChecksum(input.order.tokenIn), BigInt(input.order.amountIn));
          assertMinAmountOut(BigInt(input.order.minAmountOut), quoted.amountOut, slippageBps);
          return await relayFeeSwap(feeChain(), setting, chain.config.chainId, input, cap, deps.postRelay ?? postJson);
        } catch (err) {
          throw feeRelayError(err);
        }
      }),

      allowances: mountProtocolRecord(PROTOCOL_AMM_ALLOWANCES, async ({ input }) => {
        const factory = deps.ammFactoryAddress();
        if (isZeroAddress(factory))
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message: 'protocol.amm_factory_unset: AMM factory is not configured (PROTOCOL_AMM_FACTORY_ADDRESS).',
          });
        try {
          return await listAllowances(chain, await readPairs(factory), toChecksum(input.owner));
        } catch (err) {
          throw toTrpcError(err);
        }
      }),

      routes: mountProtocolRecord(PROTOCOL_AMM_ROUTES, async ({ input }) => {
        const factory = deps.ammFactoryAddress();
        if (isZeroAddress(factory))
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message: 'protocol.amm_factory_unset: AMM factory is not configured (PROTOCOL_AMM_FACTORY_ADDRESS).',
          });
        if (input.tokenIn.toLowerCase() === input.tokenOut.toLowerCase())
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'protocol.route_same_token: pay and receive name the same token.' });
        try {
          await routable([input.tokenIn, input.tokenOut]);
          return await routeOptions(routeBalances, await readPairs(factory), {
            tokenIn: toChecksum(input.tokenIn),
            tokenOut: toChecksum(input.tokenOut),
            amountIn: BigInt(input.amountIn),
            exclude: input.exclude.map((address) => toChecksum(address)),
          });
        } catch (err) {
          throw toTrpcError(err);
        }
      }),

      quoteFromPool: mountProtocolRecord(PROTOCOL_AMM_QUOTE_FROM_POOL, async ({ input }) => {
        try {
          const pool = toChecksum(input.pool);
          const quoted = await freshPoolQuote(chain, pool, toChecksum(input.tokenIn), BigInt(input.amountIn));
          return {
            amountOut: quoted.amountOut.toString(),
            priceImpactBps: quoted.priceImpactBps,
            reserveIn: quoted.reserveIn.toString(),
            reserveOut: quoted.reserveOut.toString(),
            feeBps: quoted.feeBps,
            reservesFromChain: true as const,
            blockTimestampLast: quoted.blockTimestampLast,
          };
        } catch (err) {
          throw toTrpcError(err);
        }
      }),

      buildSwapExactIn: mountProtocolRecord(PROTOCOL_AMM_BUILD_SWAP_EXACT_IN, async ({ input }) => {
        try {
          const slippageBps = requireSwapSlippageBps(deps.swapSlippageBps());
          const pool = toChecksum(input.pool);
          const tokenIn = toChecksum(input.tokenIn);
          const amountIn = BigInt(input.amountIn);
          const minAmountOut = BigInt(input.minAmountOut);
          const [token0, token1] = await Promise.all([chain.poolToken0(pool), chain.poolToken1(pool)]);
          await routable([tokenIn, token0, token1]);
          const quoted = await freshPoolQuote(chain, pool, tokenIn, amountIn);
          assertMinAmountOut(minAmountOut, quoted.amountOut, slippageBps);
          const call = buildSwapExactIn(pool, tokenIn, amountIn, minAmountOut, toChecksum(input.to));
          return { to: call.to, data: call.data, value: call.value, summary: call.summary };
        } catch (err) {
          throw toTrpcError(err);
        }
      }),

      checkApproval: mountProtocolRecord(PROTOCOL_AMM_CHECK_APPROVAL, async ({ input }) => {
        try {
          const [owner, token, spender] = [toChecksum(input.owner), toChecksum(input.token), toChecksum(input.spender)];
          requireApprovalTargets(token, spender);
          const amount = parseApprovalAmount(input.amount);
          const read = await chain.tokenAllowance(token, owner, spender);
          const directChangeReverts =
            read.value > 0n && read.value < amount ? await chain.directApproveReverts(token, owner, spender, amount) : false;
          const plan = planApproval({ token, spender, amount, current: read.value, unlimited: input.unlimited, directChangeReverts });
          return {
            needsApproval: plan.needsApproval,
            resetFirst: plan.resetFirst,
            current: read.value.toString(),
            blockNumber: read.blockNumber.toString(),
            unlimited: plan.needsApproval && input.unlimited,
            calls: plan.calls.map((call) => ({ to: call.to, data: call.data, value: call.value, summary: call.summary })),
          };
        } catch (err) {
          throw toTrpcError(err);
        }
      }),

      buildRevoke: mountProtocolRecord(PROTOCOL_AMM_BUILD_REVOKE, ({ input }) => {
        try {
          const [token, spender] = [toChecksum(input.token), toChecksum(input.spender)];
          requireApprovalTargets(token, spender);
          const call = buildRevoke(token, spender);
          return { to: call.to, data: call.data, value: call.value, summary: call.summary };
        } catch (err) {
          throw toTrpcError(err);
        }
      }),
    }),
  });
}
