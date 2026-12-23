import { z } from 'zod';
import { getAddress as toChecksum } from 'viem';
import type { Address, Hex } from 'viem';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { PROTOCOL_AMM_PAIRS } from '@intafaced/contracts/protocol-amm-procedures';
import { computeAccountAddress, AddressDerivationError } from './accounts/address.js';
import type { ProtocolChain } from './chain/client.js';
import { ChainUnavailableError, CHAIN_PUBLIC_TEXT, classifyChainError, isZeroAddress } from './chain/availability.js';
import type { SessionRelay } from './session/relay.js';
import { createSessionSpec, sessionSpecFromWire, SessionScopeError } from './session/spec.js';
import { pairsReader } from './amm/pairs.js';
import { type PriceSetting } from './amm/prices.js';
import { createPqAccountRouter } from './pq-account/router.js';
import type { RelaySendStore } from './pq-account/relay-cap.js';
import type { PqAccountSetting } from './pq-account/pq-account.js';
import { createPortfolioRouter } from './amm/portfolio-router.js';
import { portfolioChain } from './amm/portfolio.js';
import { createEscrowRouter } from './escrow/router.js';
import { tokenLogsChain } from './amm/token-reader.js';
import { listSessions } from './session/list.js';
import { protocolHealthHonesty } from './health-honesty.js';
import { mountProtocolRecord } from './record-mount.js';
import {
  PROTOCOL_BUILD_SESSION_GRANT,
  PROTOCOL_BUILD_SESSION_REVOKE,
  PROTOCOL_CHAIN_STATUS,
  PROTOCOL_DEPLOYMENTS_LIST,
  PROTOCOL_HEALTH,
  PROTOCOL_PREDICT_ADDRESS,
  PROTOCOL_REPRESENTATION_ACCEPT,
  PROTOCOL_REPRESENTATION_STATUS,
  PROTOCOL_SESSIONS_LIST,
} from '@intafaced/contracts/protocol-procedures';
import { deploymentsFor } from './networks/registry.js';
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
  if (err instanceof RepresentationRefusedError) {
    const code =
      err.code === REPRESENTATION_UNSET
        ? 'PRECONDITION_FAILED'
        : err.code === REPRESENTATION_SIGNATURE_NOT_OWNER
          ? 'FORBIDDEN'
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
  relay: SessionRelay;
  relayEnabled: () => boolean;
  ammFactoryAddress: () => Address;
  p2pEscrow?: () => { escrow: Address | null; judge: Address | null; mainnet: boolean };
  postRelay?: (url: string, body: unknown) => Promise<{ status: number; body: unknown }>;
  priceSetting?: () => PriceSetting | null;
  now?: () => Date;
  representation?: {
    store: RepresentationStore;
    setting: () => RepresentationSetting | null;
  };
  addressBook?: Omit<AddressBookDeps, 'chainId'>;
  venueWallet?: Omit<VenueConnectionDeps, 'chainId'> & { chainId?: VenueConnectionDeps['chainId'] };
  embeddedWallet?: EmbeddedWalletRouterDeps;
  testGifts?: TestGiftStore;
  pqAccount?: () => PqAccountSetting | null;
  pqRelaySends?: RelaySendStore;
}

const unwiredRelaySendStore: RelaySendStore = {
  take: () => Promise.reject(new Error('post-quantum relayer send store is not wired')),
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

  return router({
    health: mountProtocolRecord(PROTOCOL_HEALTH, () =>
      protocolHealthHonesty({
        relayEnabled: deps.relayEnabled(),
        factoryConfigured: !isZeroAddress(chain.config.factory) && !isZeroAddress(chain.config.implementation),
      }),
    ),

    chainStatus: mountProtocolRecord(PROTOCOL_CHAIN_STATUS, async () => {
      const status = await chain.status();
      return {
        ...status,
        usable: status.reachable && status.suiteDeployed,
        launchUsable: status.reachable && status.tokenFactoryDeployed,
      };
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

    escrow: createEscrowRouter({
      chain: () => chain.client,
      setting: () => ({ chainId: chain.config.chainId, ...(deps.p2pEscrow?.() ?? { escrow: null, judge: null, mainnet: true }) }),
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
    }),
  });
}
