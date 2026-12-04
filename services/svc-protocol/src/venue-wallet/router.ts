import { createHash } from 'node:crypto';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import {
  PROTOCOL_VENUE_WALLET_AUTHORIZE,
  PROTOCOL_VENUE_WALLET_CHALLENGE,
  PROTOCOL_VENUE_WALLET_CHECK,
  PROTOCOL_VENUE_WALLET_DISCONNECT,
  PROTOCOL_VENUE_WALLET_OPEN,
  PROTOCOL_VENUE_WALLET_SCREEN,
  PROTOCOL_VENUE_WALLET_STATUS,
} from '@intafaced/contracts/protocol-wallet-procedures';
import { mountProtocolRecord } from '../record-mount.js';
import type { EmbeddedWalletStore } from '../embedded-wallet/embedded.js';
import { embeddedWalletTrpcError } from '../embedded-wallet/router.js';
import { getAddress as toChecksum, type Address } from 'viem';
import { WALLET_SESSION_UNSET, WALLET_SIGNATURE_NOT_OWNER } from '../address-book/session.js';
import {
  VENUE_CHALLENGE_USED,
  VENUE_CONNECTION_EXPIRED,
  VENUE_CONNECTION_NONE,
  VENUE_CONNECTION_TTL_UNSET,
  VenueConnectionRefusedError,
  WALLET_SANCTIONED,
  WALLET_SANCTIONS_UNSET,
  authorizeVenueAction,
  checkVenueWalletLive,
  connectionStatus,
  issueVenueChallenge,
  madeWalletVerdict,
  openVenueConnection,
  screenVenueWalletAddress,
  type VenueConnectionDeps,
  type VenueConnectionRefusalCode,
  type VenueConnectionRecord,
  type VenueConnectionStore,
  type WalletSanctionsList,
} from './connection.js';

/**
 * `venueWallet.*` (J-wallet-09): a signed-in person's own wallet connected to their account. Every procedure needs a
 * person (no service caller) and runs the jurisdiction guard first, so a visitor from a blocked region is refused
 * `denied.region_blocked` with its reason before a message is written. The person comes from the signed principal, never
 * from the input; the wallet's ownership comes from its own signature.
 */
export interface VenueWalletRouterDeps extends VenueConnectionDeps {
  now?: () => Date;
  /**
   * Spends one paid signature for the Connect message the person's wallet is about to sign (embedded-wallet
   * paid-signatures.ts); a refusal means no message is written. Absent, nothing is counted.
   */
  spend?: (input: { userId: string; address: string; key: string; now: Date }) => Promise<unknown>;
  /** Recorded embedded wallets, so `venueWallet.check` admits a person's own non-disconnected, unsanctioned embedded wallet. */
  embedded?: Pick<EmbeddedWalletStore, 'find'>;
}

/** How each refusal reaches the wire. Unlisted codes (an invalid challenge, an unlisted origin) are BAD_REQUEST. */
const HTTP_CODE: Partial<Record<VenueConnectionRefusalCode, TRPCError['code']>> = {
  [WALLET_SESSION_UNSET]: 'PRECONDITION_FAILED',
  [VENUE_CONNECTION_TTL_UNSET]: 'PRECONDITION_FAILED',
  [WALLET_SANCTIONS_UNSET]: 'PRECONDITION_FAILED',
  [VENUE_CONNECTION_NONE]: 'PRECONDITION_FAILED',
  [VENUE_CONNECTION_EXPIRED]: 'PRECONDITION_FAILED',
  [WALLET_SANCTIONED]: 'FORBIDDEN',
  [WALLET_SIGNATURE_NOT_OWNER]: 'FORBIDDEN',
  [VENUE_CHALLENGE_USED]: 'CONFLICT',
};

/** The refusal's code leads the message, as the wallet session's do, so the page can read it. */
export function venueWalletTrpcError(err: unknown): TRPCError {
  if (err instanceof TRPCError) return err;
  if (err instanceof VenueConnectionRefusedError) {
    const code = HTTP_CODE[err.code] ?? 'BAD_REQUEST';
    return new TRPCError({ code, message: `${err.code}: ${err.message}`, cause: err });
  }
  return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: 'Protocol request failed', cause: err });
}

const out = (row: VenueConnectionRecord, now: Date, sanctions: WalletSanctionsList | null) => ({
  address: row.address,
  chainId: row.chainId,
  connectedAt: row.connectedAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
  status: connectionStatus(row, now, sanctions),
  holdsKey: false as const,
});

export function createVenueWalletRouter(deps: VenueWalletRouterDeps) {
  const now = deps.now ?? (() => new Date());
  const guarded = async <T>(work: () => Promise<T> | T): Promise<T> => {
    try {
      return await work();
    } catch (err) {
      throw venueWalletTrpcError(err);
    }
  };
  return router({
    challenge: mountProtocolRecord(PROTOCOL_VENUE_WALLET_CHALLENGE, ({ ctx, input }) =>
      guarded(async () => {
        const at = now();
        const issued = issueVenueChallenge(deps, { userId: ctx.principal.userId, ...input }, at);
        const key = `venue-connect:${createHash('sha256').update(issued.challenge).digest('hex').slice(0, 32)}`;
        await deps.spend?.({ userId: ctx.principal.userId, address: input.address, key, now: at }).catch((err: unknown) => {
          throw embeddedWalletTrpcError(err);
        });
        return { message: issued.message, challenge: issued.challenge, expiresAt: issued.expiresAt.toISOString() };
      }),
    ),
    open: mountProtocolRecord(PROTOCOL_VENUE_WALLET_OPEN, ({ ctx, input }) =>
      guarded(async () => {
        const at = now();
        return out(await openVenueConnection(deps, { userId: ctx.principal.userId, ...input }, at), at, deps.sanctions());
      }),
    ),
    status: mountProtocolRecord(PROTOCOL_VENUE_WALLET_STATUS, ({ ctx }) =>
      guarded(async () => {
        const at = now();
        const rows = await deps.store.list(ctx.principal.userId, deps.chainId());
        // The made wallet's verdict comes from the same check a signed action runs (#13081): a disconnected one is not
        // listed above, and without this the page could not tell it from one that never needed a row.
        const made = await madeWalletVerdict(deps, ctx.principal.userId, at);
        return { connections: rows.map((row) => out(row, at, deps.sanctions())), made };
      }),
    ),
    disconnect: mountProtocolRecord(PROTOCOL_VENUE_WALLET_DISCONNECT, ({ ctx, input }) =>
      guarded(async () => {
        const address = toChecksum(input.address.toLowerCase() as Address);
        // Disconnecting a wallet that is not connected answers the same: the end state is the one asked for.
        await deps.store.revoke(ctx.principal.userId, deps.chainId(), address, now());
        return { address, disconnected: true as const };
      }),
    ),
    authorize: mountProtocolRecord(PROTOCOL_VENUE_WALLET_AUTHORIZE, ({ ctx, input }) =>
      guarded(() => authorizeVenueAction(deps, { userId: ctx.principal.userId, ...input }, now())),
    ),
    check: mountProtocolRecord(PROTOCOL_VENUE_WALLET_CHECK, ({ input }) => guarded(() => checkVenueWalletLive(deps, input, now()))),
    screen: mountProtocolRecord(PROTOCOL_VENUE_WALLET_SCREEN, ({ input }) => guarded(() => screenVenueWalletAddress(deps, input))),
  });
}

/** A connection store that is not wired: nothing is connected, and connecting fails loudly rather than pretending. */
export const unwiredVenueConnectionStore: VenueConnectionStore = {
  open: async () => {
    throw new Error('venue connection store is not wired');
  },
  list: async () => [],
  find: async () => null,
  revoke: async () => false,
};
