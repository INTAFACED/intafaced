import { forwardedPrincipalHeaders } from '@intafaced/contracts/edge';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import {
  WALLET_NODE_DOWN,
  WALLET_NODE_NO_WALLET,
  WALLET_NODE_UNSET,
  WALLET_SEND_REAL_NETWORK,
  WALLET_SEND_REFUSED,
  WALLET_SEND_TOO_MANY,
  type ProtocolEmbeddedWalletRefusal,
} from '@intafaced/contracts/protocol-embedded-wallet';
import { gasSponsorFromSetting, type GasSponsorSetting } from './gas-sponsor.js';
import {
  PROTOCOL_EMBEDDED_WALLET_BACKED_UP,
  PROTOCOL_EMBEDDED_WALLET_CREATE,
  PROTOCOL_EMBEDDED_WALLET_MAY_SIGN,
  PROTOCOL_EMBEDDED_WALLET_OUTCOME,
  PROTOCOL_EMBEDDED_WALLET_READ,
  PROTOCOL_EMBEDDED_WALLET_SEND,
  PROTOCOL_EMBEDDED_WALLET_SPEND,
  PROTOCOL_EMBEDDED_WALLET_STATUS,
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
  signerTicketOf,
  type EmbeddedProviderOutcomeLine,
  type EmbeddedWalletDeps,
  type EmbeddedWalletRow,
  type EmbeddedWalletStore,
} from './embedded.js';
import { walletNodeReader, type NodePost, type WalletNodes } from './node-read.js';
import { walletNodeSender, walletThatSends } from './node-send.js';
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
  [WALLET_SEND_REAL_NETWORK]: 'FORBIDDEN',
  [WALLET_SEND_REFUSED]: 'BAD_REQUEST',
  [WALLET_SEND_TOO_MANY]: 'TOO_MANY_REQUESTS',
};

export function embeddedWalletTrpcError(err: unknown): TRPCError {
  if (err instanceof TRPCError) return err;
  if (err instanceof EmbeddedWalletRefusedError)
    return new TRPCError({ code: HTTP_CODE[err.code], message: `${err.code}: ${err.message}`, cause: err });
  return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Protocol request failed', cause: err });
}

const embeddedWalletOut = (row: EmbeddedWalletRow, signerTicket?: string | null) => ({
  address: row.address,
  providerWalletId: row.providerWalletId,
  provider: row.provider,
  idempotencyKey: row.idempotencyKey,
  createdAt: row.createdAt.toISOString(),
  test: row.test,
  holdsKey: false as const,
  ...(signerTicket ? { signerTicket } : {}),
});

export function createEmbeddedWalletRouter(deps: EmbeddedWalletRouterDeps) {
  const now = deps.now ?? (() => new Date());
  const paid = paidSignatureDeps(deps);
  const node = {
    store: deps.store,
    nodes: deps.nodes ?? ((): WalletNodes => ({ kind: 'unset' })),
    ...(deps.nodePost ? { post: deps.nodePost } : {}),
  };
  const readNode = walletNodeReader(node);
  const send = walletNodeSender(node);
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
        const { provider, wallet, signerTicket, second, first } = await embeddedWalletStatus(deps, ctx.principal.userId);
        return {
          provider,
          wallet: wallet ? embeddedWalletOut(wallet, signerTicket) : null,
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
    read: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_READ, ({ ctx, input }) => guarded(() => readNode(ctx.principal.userId, input))),
    maySign: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_MAY_SIGN, ({ ctx, input: { chainId, unsigned } }) =>
      guarded(async () => {
        const { userId } = ctx.principal;
        const { wallet } = await walletThatSends(node, userId, chainId);
        return spendPaidSignature(paid, { userId, address: wallet.address, key: `send:${chainId}:${unsigned.toLowerCase()}`, now: now() });
      }),
    ),
    send: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_SEND, ({ ctx, input }) => guarded(() => send(ctx.principal.userId, input))),
    create: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_CREATE, ({ ctx, input }) =>
      guarded(async () => {
        const { row, created } = await createEmbeddedWallet(
          deps,
          { userId: ctx.principal.userId, passkey: input.passkey, second: input.second, forwarded: forwardedPrincipalHeaders(ctx) },
          now(),
        );
        return { wallet: embeddedWalletOut(row, await signerTicketOf(deps, row)), created };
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
