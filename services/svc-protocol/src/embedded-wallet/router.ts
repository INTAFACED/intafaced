import { forwardedPrincipalHeaders } from '@intafaced/contracts/edge';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import type { ProtocolEmbeddedWalletRefusal } from '@intafaced/contracts/protocol-embedded-wallet';
import { gasSponsorFromSetting, type GasSponsorSetting } from './gas-sponsor.js';
import {
  PROTOCOL_EMBEDDED_WALLET_CREATE,
  PROTOCOL_EMBEDDED_WALLET_OUTCOME,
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
  type EmbeddedProviderOutcomeLine,
  type EmbeddedWalletDeps,
  type EmbeddedWalletRow,
  type EmbeddedWalletStore,
} from './embedded.js';
import {
  MemoryPaidSignatureStore,
  PAID_SIGNATURE_CEILING_UNSET,
  PAID_SIGNATURES_SPENT,
  spendPaidSignature,
  type PaidSignatureDeps,
  type PaidSignaturesLine,
  type PaidSignatureStore,
} from './paid-signatures.js';

/**
 * `embeddedWallet.*` (J-wallet-22): the signed-in person's own embedded self-custody wallet. Every procedure needs a
 * person (no service caller) and runs the jurisdiction guard first, so a visitor from a blocked region is refused
 * `denied.region_blocked` with its reason before the provider is asked anything. The person comes from the signed
 * principal, never from the input.
 */
export interface EmbeddedWalletRouterDeps extends EmbeddedWalletDeps {
  now?: () => Date;
  /** The owner's gas-sponsor setting, read once at boot (gas-sponsor.ts). Absent reads as the blank setting: no sponsor. */
  gasSponsor?: GasSponsorSetting;
  /**
   * Where a provider outcome the page reported goes: index.ts writes it as one log line, which the beta's status
   * counts. Absent, nothing is counted and `outcome` answers `recorded: false`.
   */
  outcomes?: (line: EmbeddedProviderOutcomeLine) => void;
  /** Where this month's paid signatures are counted. Absent, nothing is counted and the ceiling below stands alone. */
  paid?: PaidSignatureStore;
  /** The month's ceiling on paid signatures, read at boot; absent or null refuses every one. */
  paidCeiling?: () => number | null;
  /** Where each counted or refused paid signature's line goes: index.ts writes it to the log the beta's status reads. */
  paidLog?: (line: PaidSignaturesLine) => void;
}

/** The paid-signature counter these deps describe, for the embedded wallet's own spend and the venue Connect challenge. */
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
};

/** The refusal's code leads the message, as the venue wallet's do, so the page can read it. */
export function embeddedWalletTrpcError(err: unknown): TRPCError {
  if (err instanceof TRPCError) return err;
  if (err instanceof EmbeddedWalletRefusedError)
    return new TRPCError({ code: HTTP_CODE[err.code], message: `${err.code}: ${err.message}`, cause: err });
  return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Protocol request failed', cause: err });
}

/** The wire record: the address and the provider's wallet id. There is no key field to fill. */
export const embeddedWalletOut = (row: EmbeddedWalletRow) => ({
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
        const { provider, wallet } = await embeddedWalletStatus(deps, ctx.principal.userId);
        return {
          provider,
          wallet: wallet ? embeddedWalletOut(wallet) : null,
          gasSponsor: deps.gasSponsor ?? gasSponsorFromSetting(undefined),
        };
      }),
    ),
    create: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_CREATE, ({ ctx, input }) =>
      guarded(async () => {
        const { row, created } = await createEmbeddedWallet(
          deps,
          { userId: ctx.principal.userId, passkey: input.passkey, forwarded: forwardedPrincipalHeaders(ctx) },
          now(),
        );
        return { wallet: embeddedWalletOut(row), created };
      }),
    ),
    spend: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_SPEND, ({ ctx, input }) =>
      guarded(() => spendPaidSignature(paid, { userId: ctx.principal.userId, address: input.address, key: input.actionKey, now: now() })),
    ),
    outcome: mountProtocolRecord(PROTOCOL_EMBEDDED_WALLET_OUTCOME, ({ ctx, input }) =>
      guarded(async () => ({ recorded: await recordProviderOutcome(deps, { userId: ctx.principal.userId, ...input, now: now() }) })),
    ),
  });
}

/** A store that is not wired: nobody has a wallet, and making one fails loudly rather than pretending. */
export const unwiredEmbeddedWalletStore: EmbeddedWalletStore = {
  find: async () => null,
  insert: async () => {
    throw new Error('embedded wallet store is not wired');
  },
};
