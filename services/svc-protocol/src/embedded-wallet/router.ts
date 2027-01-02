import { forwardedPrincipalHeaders } from '@intafaced/contracts/edge';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { getAddress, type Address } from 'viem';
import {
  WALLET_NODE_DOWN,
  WALLET_NODE_NO_WALLET,
  WALLET_NODE_UNSET,
  type ProtocolEmbeddedWalletRefusal,
} from '@intafaced/contracts/protocol-embedded-wallet';
import {
  WALLET_KEY_SIGN_IN_AGAIN,
  WALLET_SEND_CLOSED,
  WALLET_SEND_FEE,
  WALLET_SEND_FREEZE_UNREAD,
  WALLET_SEND_FROZEN,
  WALLET_SEND_LIMIT_UNREAD,
  WALLET_SEND_OFF,
  WALLET_SEND_OVER_DAY,
  WALLET_SEND_REAL_NETWORK,
  WALLET_SEND_REFUSED,
  WALLET_SEND_STOPPED,
  WALLET_SEND_TOO_MANY,
  WALLET_SEND_TWICE,
} from '@intafaced/contracts/protocol-embedded-wallet-send';
import { gasSponsorFromSetting, type GasSponsorSetting } from './gas-sponsor.js';
import {
  PROTOCOL_EMBEDDED_WALLET_BACKED_UP,
  PROTOCOL_EMBEDDED_WALLET_CREATE,
  PROTOCOL_EMBEDDED_WALLET_OUTCOME,
  PROTOCOL_EMBEDDED_WALLET_READ,
  PROTOCOL_EMBEDDED_WALLET_READ_ALL,
  PROTOCOL_EMBEDDED_WALLET_SPEND,
  PROTOCOL_EMBEDDED_WALLET_STATUS,
  PROTOCOL_EMBEDDED_WALLET_TICKET,
} from '@intafaced/contracts/protocol-wallet-procedures';
import {
  PROTOCOL_EMBEDDED_WALLET_AGAIN,
  PROTOCOL_EMBEDDED_WALLET_CLOSE,
  PROTOCOL_EMBEDDED_WALLET_HANDED_IN,
  PROTOCOL_EMBEDDED_WALLET_MAY_SIGN,
  PROTOCOL_EMBEDDED_WALLET_OPEN,
  PROTOCOL_EMBEDDED_WALLET_SEND,
} from '@intafaced/contracts/protocol-wallet-send-procedures';
import { mountProtocolRecord } from '../record-mount.js';
import {
  EMBEDDED_PROVIDER_DOWN,
  EMBEDDED_PROVIDER_UNSET,
  EMBEDDED_PROVIDER_UNWIRED,
  EMBEDDED_WALLET_MISMATCH,
  EmbeddedWalletRefusedError,
  createEmbeddedWallet,
  embeddedWalletStatus,
  passkeysOf,
  recordProviderOutcome,
  ticketOf,
  type EmbeddedProviderOutcomeLine,
  type EmbeddedWalletDeps,
  type EmbeddedWalletRow,
  type EmbeddedWalletStore,
} from './embedded.js';
import { signatureCounter } from './may-sign.js';
import { walletNodeReader, type NodePost, type WalletNodes } from './node-read.js';
import {
  closedAlready,
  nodeThatSends,
  theirs,
  walletNodeSender,
  walletSendsAgain,
  walletsOf,
  type WalletNodeSendDeps,
} from './node-send.js';
import {
  MemoryPaidSignatureStore,
  PAID_SIGNATURE_CEILING_UNSET,
  PAID_SIGNATURES_GONE,
  PAID_SIGNATURES_SPENT,
  paidSignaturesLeft,
  type PaidSignatureDeps,
  type PaidSignaturesLine,
  type PaidSignatureStore,
} from './paid-signatures.js';
import { MemorySendStore, type SendStore } from './sends.js';
import type { MayLeave } from './while-paused.js';

export interface EmbeddedWalletRouterDeps extends EmbeddedWalletDeps {
  now?: () => Date;
  gasSponsor?: GasSponsorSetting;
  outcomes?: (line: EmbeddedProviderOutcomeLine) => void;
  paid?: PaidSignatureStore;
  paidCeiling?: () => number | null;
  paidLog?: (line: PaidSignaturesLine) => void;
  nodes?: () => WalletNodes;
  nodePost?: NodePost;
  /** So many a person may hand in within an hour. */
  mayHandIn?: WalletNodeSendDeps['mayHandIn'];
  /** Every press that sends from a made wallet, and what became of it. */
  sends?: SendStore;
  /** Where protected accounts are kept on a network, and whether a key is one this person showed us as theirs. */
  keeperOn?: (chainId: number) => Address | null;
  isOwnKey?: (userId: string, chainId: number, key: Address) => Promise<boolean>;
  /** Why something stays here. Null: it may be signed and sent. Without it nothing is, because nobody could say. */
  staysHere?: MayLeave;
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
  [PAID_SIGNATURES_GONE]: 'TOO_MANY_REQUESTS',
  [PAID_SIGNATURE_CEILING_UNSET]: 'PRECONDITION_FAILED',
  [WALLET_NODE_UNSET]: 'PRECONDITION_FAILED',
  [WALLET_NODE_NO_WALLET]: 'NOT_FOUND',
  [WALLET_NODE_DOWN]: 'SERVICE_UNAVAILABLE',
  [WALLET_SEND_REAL_NETWORK]: 'FORBIDDEN',
  [WALLET_SEND_REFUSED]: 'BAD_REQUEST',
  [WALLET_SEND_TOO_MANY]: 'TOO_MANY_REQUESTS',
  [WALLET_SEND_FEE]: 'BAD_REQUEST',
  [WALLET_SEND_CLOSED]: 'CONFLICT',
  [WALLET_SEND_TWICE]: 'CONFLICT',
  [WALLET_SEND_FROZEN]: 'FORBIDDEN',
  [WALLET_SEND_FREEZE_UNREAD]: 'SERVICE_UNAVAILABLE',
  [WALLET_SEND_OFF]: 'FORBIDDEN',
  [WALLET_SEND_STOPPED]: 'FORBIDDEN',
  [WALLET_SEND_OVER_DAY]: 'CONFLICT',
  [WALLET_SEND_LIMIT_UNREAD]: 'SERVICE_UNAVAILABLE',
  [WALLET_KEY_SIGN_IN_AGAIN]: 'FORBIDDEN',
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
  ...(row.credentialId === undefined ? {} : { credentialId: row.credentialId }),
  holdsKey: false as const,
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
  const staysHere = deps.staysHere ?? (async () => 'unanswered' as const);
  const counter = signatureCounter({ ...node, paid, staysHere, keeperOn: deps.keeperOn, isOwnKey: deps.isOwnKey });
  const sends = deps.sends ?? new MemorySendStore();
  const walletOf = walletsOf(deps.store, deps.seconds);
  const send = walletNodeSender({
    ...node,
    walletOf,
    sends,
    ...(deps.mayHandIn ? { mayHandIn: deps.mayHandIn } : {}),
    counted: counter.sent,
    keeperOn: deps.keeperOn ?? (() => null),
    isOwnKey: deps.isOwnKey ?? (async () => false),
    staysHere,
    now,
  });
  const again = walletSendsAgain({ ...node, walletOf, sends, staysHere, keeperOn: deps.keeperOn ?? (() => null), now });
  const whatWentIn = async (of: { wallet: Address; chainId: number }, from: number) => ({
    handedIn: (await sends.handedIn(of, from)).map((one) => ({
      hash: one.hash,
      nonce: one.nonce,
      call: one.call,
      to: one.to,
      maxFeePerGas: one.maxFeePerGas.toString(),
      maxPriorityFeePerGas: one.maxPriorityFeePerGas.toString(),
      agoMs: one.agoMs,
    })),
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
        const { userId } = ctx.principal;
        const { provider, wallet, second, first } = await embeddedWalletStatus(deps, userId);
        const signatures = wallet && !wallet.test ? await paidSignaturesLeft(paid, { userId, now: now() }) : null;
        const nodes = node.nodes();
        const real = nodes.kind === 'set' && wallet && !wallet.test ? [...(nodes.real?.urls.keys() ?? [])] : [];
        return {
          provider,
          ...(real.length ? { sendsOn: real } : {}),
          wallet: wallet ? embeddedWalletOut(wallet) : null,
          gasSponsor: deps.gasSponsor ?? gasSponsorFromSetting(undefined),
          ...(wallet?.backedUpAt ? { backedUpAt: wallet.backedUpAt.toISOString() } : {}),
          ...(wallet && !provider?.noPasskey
            ? { ways: { key: wallet.keyOutAt != null, mail: wallet.mailBackAt != null, passkeys: [...passkeysOf(wallet)] } }
            : {}),
          ...(second ? { second } : {}),
          ...(signatures ? { signatures } : {}),
          ...(first ? { first: { provider: first.provider, wallet: embeddedWalletOut(first.wallet) } } : {}),
        };
      }),
    ),
    backedUp: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_BACKED_UP, ({ ctx, input }) =>
      guarded(async () => ({
        backedUpAt: (await deps.store.markBackedUp(ctx.principal.userId, now(), input))?.backedUpAt?.toISOString() ?? null,
      })),
    ),
    ticket: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_TICKET, ({ ctx, input }) =>
      guarded(async () => ({ ticket: await ticketOf(deps, { userId: ctx.principal.userId, sessionId: ctx.principal.sid }, input) })),
    ),
    read: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_READ, ({ ctx, input }) => guarded(() => readNode(ctx.principal.userId, input))),
    readAll: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_READ_ALL, ({ ctx, input: { chainId, reads } }) =>
      guarded(async () => ({
        chainId,
        answers: await Promise.all(
          reads.map(async (one) => {
            try {
              const { result, error } = await readNode(ctx.principal.userId, { chainId, ...one });
              return { result, error };
            } catch (err) {
              // A node that is silent about one of them says nothing about the others. Any other refusal is about all of them.
              if (err instanceof EmbeddedWalletRefusedError && err.code === WALLET_NODE_DOWN) return null;
              throw err;
            }
          }),
        ),
      })),
    ),
    maySign: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_MAY_SIGN, ({ ctx, input }) =>
      guarded(() => counter.maySign(ctx.principal.userId, input, now(), ctx.principal.sid)),
    ),
    handedIn: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_HANDED_IN, ({ ctx, input: { from, chainId, wallet } }) =>
      guarded(async () => whatWentIn({ chainId, wallet: (await theirs(walletOf, ctx.principal.userId, wallet)).address }, from)),
    ),
    open: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_OPEN, ({ ctx, input: { from, ...press } }) =>
      guarded(async () => {
        nodeThatSends(node.nodes, press.chainId);
        const { address } = await theirs(walletOf, ctx.principal.userId, press.wallet);
        if ((await sends.open({ ...press, wallet: address })) === 'closed') throw closedAlready();
        // After it is open: whatever goes in from now on, for this number, is of this press.
        return whatWentIn({ chainId: press.chainId, wallet: address }, from);
      }),
    ),
    close: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_CLOSE, ({ ctx, input }) =>
      guarded(async () => sends.close({ ...input, wallet: (await theirs(walletOf, ctx.principal.userId, input.wallet)).address })),
    ),
    send: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_SEND, ({ ctx, input }) => guarded(() => send(ctx.principal.userId, input))),
    again: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_AGAIN, ({ ctx, input }) => guarded(() => again(ctx.principal, input))),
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
      // Only prepared so far. It is counted where its owner signs it, by what it is.
      guarded(async () => ({
        counted: await counter.mayPrepare({ userId: input.userId, address: getAddress(input.address), json: input.json, now: now() }),
      })),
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
  paidFor: async () => 0,
};
