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
  PROTOCOL_VENUE_WALLETS_OF,
} from '@intafaced/contracts/protocol-wallet-procedures';
import { mountProtocolRecord } from '../record-mount.js';
import { keptAlone, type EmbeddedWalletStore } from '../embedded-wallet/embedded.js';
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

export interface VenueWalletRouterDeps extends VenueConnectionDeps {
  now?: () => Date;
  spend?: (input: { userId: string; address: string; key: string; now: Date }) => Promise<unknown>;
  embedded?: Pick<EmbeddedWalletStore, 'find'>;
}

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

function venueWalletTrpcError(err: unknown): TRPCError {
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
        const made = await madeWalletVerdict(deps, ctx.principal.userId, at);
        return { connections: rows.map((row) => out(row, at, deps.sanctions())), made };
      }),
    ),
    disconnect: mountProtocolRecord(PROTOCOL_VENUE_WALLET_DISCONNECT, ({ ctx, input }) =>
      guarded(async () => {
        const address = toChecksum(input.address.toLowerCase() as Address);
        await deps.store.revoke(ctx.principal.userId, deps.chainId(), address, now());
        return { address, disconnected: true as const };
      }),
    ),
    authorize: mountProtocolRecord(PROTOCOL_VENUE_WALLET_AUTHORIZE, ({ ctx, input }) =>
      guarded(() => authorizeVenueAction(deps, { userId: ctx.principal.userId, ...input }, now())),
    ),
    check: mountProtocolRecord(PROTOCOL_VENUE_WALLET_CHECK, ({ input }) => guarded(() => checkVenueWalletLive(deps, input, now()))),
    walletsOf: mountProtocolRecord(PROTOCOL_VENUE_WALLETS_OF, ({ input }) =>
      guarded(async () => {
        if (!deps.embedded) throw new Error('nothing here can say which wallet was made for this person');
        const [made, rows] = await Promise.all([deps.embedded.find(input.userId), deps.store.list(input.userId, deps.chainId())]);
        return {
          made: made && { address: made.address, test: made.test, keptAt: keptAlone(made)?.toISOString() ?? null },
          connected: rows.map((row) => row.address),
        };
      }),
    ),
    screen: mountProtocolRecord(PROTOCOL_VENUE_WALLET_SCREEN, ({ input }) => guarded(() => screenVenueWalletAddress(deps, input))),
  });
}

export const unwiredVenueConnectionStore: VenueConnectionStore = {
  open: async () => {
    throw new Error('venue connection store is not wired');
  },
  list: async () => [],
  find: async () => null,
  revoke: async () => false,
};
