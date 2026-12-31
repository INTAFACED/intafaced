import { forwardedPrincipalHeaders } from '@intafaced/contracts/edge';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import {
  WALLET_NODE_DOWN,
  WALLET_NODE_NO_WALLET,
  WALLET_NODE_UNSET,
  type ProtocolEmbeddedWalletRefusal,
} from '@intafaced/contracts/protocol-embedded-wallet';
import { gasSponsorFromSetting, type GasSponsorSetting } from './gas-sponsor.js';
import {
  PROTOCOL_EMBEDDED_WALLET_BACKED_UP,
  PROTOCOL_EMBEDDED_WALLET_CREATE,
  PROTOCOL_EMBEDDED_WALLET_OUTCOME,
  PROTOCOL_EMBEDDED_WALLET_READ,
  PROTOCOL_EMBEDDED_WALLET_SPEND,
  PROTOCOL_EMBEDDED_WALLET_STATUS,
  PROTOCOL_EMBEDDED_WALLET_TICKET,
} from '@intafaced/contracts/protocol-wallet-procedures';
import { mountProtocolRecord } from '../record-mount.js';
import {
  EMBEDDED_PROVIDER_DOWN,
  EMBEDDED_PROVIDER_UNSET,
  EMBEDDED_PROVIDER_UNWIRED,
  EMBEDDED_WALLET_MISMATCH,
  EmbeddedWalletRefusedError,
  createEmbeddedWallet,
  embeddedWalletStatus,
  recordProviderOutcome,
  ticketOf,
  type EmbeddedProviderOutcomeLine,
  type EmbeddedWalletDeps,
  type EmbeddedWalletRow,
  type EmbeddedWalletStore,
} from './embedded.js';
import { walletNodeReader, type NodePost, type WalletNodes } from './node-read.js';
import {
  MemoryPaidSignatureStore,
  PAID_SIGNATURE_CEILING_UNSET,
  PAID_SIGNATURES_SPENT,
  spendPaidSignature,
  type PaidSignatureDeps,
  type PaidSignaturesLine,
  type PaidSignatureStore,
} from './paid-signatures.js';

export interface EmbeddedWalletRouterDeps extends EmbeddedWalletDeps {
  now?: () => Date;
  gasSponsor?: GasSponsorSetting;
  outcomes?: (line: EmbeddedProviderOutcomeLine) => void;
  paid?: PaidSignatureStore;
  paidCeiling?: () => number | null;
  paidLog?: (line: PaidSignaturesLine) => void;
  nodes?: () => WalletNodes;
  nodePost?: NodePost;
}

export function paidSignatureDeps(deps: EmbeddedWalletRouterDeps): PaidSignatureDeps {
  return {
    store: deps.store,
    paid: deps.paid ?? new MemoryPaidSignatureStore(),
    ceiling: deps.paidCeiling ?? (() => null),
    ...(deps.paidLog ? { log: deps.paidLog } : {}),
  };
}

const HTTP_CODE: Record<ProtocolEmbeddedWalletRefusal, TRPCError['code']> = {
  [EMBEDDED_PROVIDER_UNSET]: 'PRECONDITION_FAILED',
  [EMBEDDED_PROVIDER_UNWIRED]: 'PRECONDITION_FAILED',
  [EMBEDDED_PROVIDER_DOWN]: 'SERVICE_UNAVAILABLE',
  [EMBEDDED_WALLET_MISMATCH]: 'CONFLICT',
  [PAID_SIGNATURES_SPENT]: 'TOO_MANY_REQUESTS',
  [PAID_SIGNATURE_CEILING_UNSET]: 'PRECONDITION_FAILED',
  [WALLET_NODE_UNSET]: 'PRECONDITION_FAILED',
  [WALLET_NODE_NO_WALLET]: 'NOT_FOUND',
  [WALLET_NODE_DOWN]: 'SERVICE_UNAVAILABLE',
};

export function embeddedWalletTrpcError(err: unknown): TRPCError {
  if (err instanceof TRPCError) return err;
  if (err instanceof EmbeddedWalletRefusedError)
    return new TRPCError({ code: HTTP_CODE[err.code], message: `${err.code}: ${err.message}`, cause: err });
  return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Protocol request failed', cause: err });
}

const embeddedWalletOut = (row: EmbeddedWalletRow) => ({
  address: row.address,
  providerWalletId: row.providerWalletId,
  provider: row.provider,
  idempotencyKey: row.idempotencyKey,
  createdAt: row.createdAt.toISOString(),
  test: row.test,
  holdsKey: false as const,
});

export function createEmbeddedWalletRouter(deps: EmbeddedWalletRouterDeps) {
  const now = deps.now ?? (() => new Date());
  const paid = paidSignatureDeps(deps);
  const readNode = walletNodeReader({
    store: deps.store,
    nodes: deps.nodes ?? (() => ({ kind: 'unset' })),
    ...(deps.nodePost ? { post: deps.nodePost } : {}),
  });
  const guarded = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (err) {
      throw embeddedWalletTrpcError(err);
    }
  };
  return router({
    status: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_STATUS, ({ ctx }) =>
      guarded(async () => {
        const { provider, wallet, second, first } = await embeddedWalletStatus(deps, ctx.principal.userId);
        return {
          provider,
          wallet: wallet ? embeddedWalletOut(wallet) : null,
          gasSponsor: deps.gasSponsor ?? gasSponsorFromSetting(undefined),
          ...(wallet?.backedUpAt ? { backedUpAt: wallet.backedUpAt.toISOString() } : {}),
          ...(second ? { second } : {}),
          ...(first ? { first: { provider: first.provider, wallet: embeddedWalletOut(first.wallet) } } : {}),
        };
      }),
    ),
    backedUp: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_BACKED_UP, ({ ctx }) =>
      guarded(async () => ({
        backedUpAt: (await deps.store.markBackedUp(ctx.principal.userId, now()))?.backedUpAt?.toISOString() ?? null,
      })),
    ),
    ticket: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_TICKET, ({ ctx, input }) =>
      guarded(async () => ({ ticket: await ticketOf(deps, { userId: ctx.principal.userId, sessionId: ctx.principal.sid }, input) })),
    ),
    read: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_READ, ({ ctx, input }) => guarded(() => readNode(ctx.principal.userId, input))),
    create: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_CREATE, ({ ctx, input }) =>
      guarded(async () => {
        const { row, created } = await createEmbeddedWallet(
          deps,
          { userId: ctx.principal.userId, passkey: input.passkey, second: input.second, forwarded: forwardedPrincipalHeaders(ctx) },
          now(),
        );
        return { wallet: embeddedWalletOut(row), created };
      }),
    ),
    spend: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_SPEND, ({ input }) =>
      guarded(() => spendPaidSignature(paid, { userId: input.userId, address: input.address, key: input.actionKey, now: now() })),
    ),
    outcome: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_OUTCOME, ({ input }) =>
      guarded(async () => ({ recorded: await recordProviderOutcome(deps, { ...input, now: now() }) })),
    ),
  });
}

export const unwiredEmbeddedWalletStore: EmbeddedWalletStore = {
  find: async () => null,
  insert: async () => {
    throw new Error('embedded wallet store is not wired');
  },
  markBackedUp: async () => null,
};
