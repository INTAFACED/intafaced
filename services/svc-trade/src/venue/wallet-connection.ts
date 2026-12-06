import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import type { ProcedureRecord, TrpcTransport } from '@intafaced/contracts/procedure';
import { trpcRecordReply, trpcRecordRequest } from '@intafaced/contracts/procedure-trpc';
import { PROTOCOL_VENUE_WALLET_CHECK, PROTOCOL_VENUE_WALLET_SCREEN } from '@intafaced/contracts/protocol-wallet-procedures';
import { PROTOCOL_PQ_ACCOUNT_OF } from '@intafaced/contracts/protocol-pq-account-procedures';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import type { VenueIntent } from '@intafaced/venue-contracts';
import { z } from 'zod';
import { UserVenueDoorError, type UserVenueDoorCode } from './user-venue-door.js';

/**
 * Venue-wallet connection and wallet sanctions gate: before the user-venue door prepares or first-submits a signed
 * action on `owner`, it asks svc-protocol's service-only `venueWallet.check`, signed as `svc-trade`. For a withdrawal
 * whose destination differs from `owner`, it also asks `venueWallet.screen` so a listed destination is refused without
 * requiring it to be connected to the caller. Before a send, it asks `pqAccount.of` for the owner's own post-quantum
 * account (J-wallet-27 #3), the one place the door sends money to.
 */
export interface VenueWalletConnectionGate {
  assertLive(userId: string, owner: string): Promise<void>;
  screenAddress(address: string): Promise<void>;
  /** The post-quantum account `owner` owns, as the chain reports it; null when it has none. */
  ownPqAccount(owner: string): Promise<string | null>;
}

const TIMEOUT_MS = 5_000;

/** Protective actions (cancels, agent revocations, and engine-sent reduce-only stops) pass so positions and keys are never stranded. */
export function requiresLiveWalletConnection(intent: VenueIntent, opts?: { readonly protectionEngine?: boolean }): boolean {
  if (intent.kind === 'cancel_order' || intent.kind === 'cancel_orders' || intent.kind === 'revoke_agent') return false;
  if (opts?.protectionEngine && intent.kind === 'place_order' && intent.reduceOnly === true) return false;
  return true;
}

const unavailable = (
  message = 'the wallet connection and sanctions check could not be completed just now, so nothing was prepared or sent; try again shortly',
) => new UserVenueDoorError(message, 'trade.wallet_connection_unavailable', 503);

export function createUnconfiguredWalletConnectionGate(): VenueWalletConnectionGate {
  const refuse = async () => {
    throw unavailable(
      'the wallet connection and sanctions check is not configured (PROTOCOL_URL is unset), so nothing was prepared or sent',
    );
  };
  return {
    assertLive: refuse,
    screenAddress: refuse,
    ownPqAccount: refuse,
  };
}

export interface VenueWalletConnectionGateOptions {
  readonly s2s?: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
  readonly fetcher?: typeof fetch | undefined;
}

const REFUSAL_MAP: ReadonlyArray<{ readonly prefix: string; readonly code: UserVenueDoorCode; readonly status: number }> = [
  { prefix: 'protocol.wallet_sanctioned: ', code: 'trade.wallet_sanctioned', status: 403 },
  { prefix: 'protocol.wallet_sanctions_unset: ', code: 'trade.wallet_sanctions_unset', status: 412 },
  { prefix: 'protocol.venue_connection_none: ', code: 'trade.wallet_connection_none', status: 412 },
  { prefix: 'protocol.venue_connection_expired: ', code: 'trade.wallet_connection_expired', status: 412 },
];

/** The gate over svc-protocol at `protocolUrl`, authenticated as `svc-trade`. */
export function createVenueWalletConnectionGate(
  protocolUrl: string,
  internalSecret: string,
  options: VenueWalletConnectionGateOptions = {},
): VenueWalletConnectionGate {
  const fetcher = options.fetcher ?? fetch;
  const sign = serviceCallSigner({
    service: 'svc-trade',
    audience: PROTOCOL_VENUE_WALLET_CHECK.service,
    legacySecret: internalSecret,
    s2s: options.s2s,
  });

  async function callProtocol<R extends ProcedureRecord & TrpcTransport>(
    record: R,
    input: z.input<R['input']>,
  ): Promise<z.output<R['output']>> {
    const sent = trpcRecordRequest(record, protocolUrl, input);
    const bodyText = sent.body ?? '';
    let res: Response;
    try {
      res = await fetcher(sent.url, {
        method: sent.method,
        headers: {
          'content-type': 'application/json',
          ...sign(bodyText, { method: sent.method, url: new URL(sent.url), contentType: 'application/json' }),
        },
        ...(sent.body === undefined ? {} : { body: sent.body }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw unavailable();
    }
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      throw unavailable();
    }
    if (res.ok) {
      const reply = trpcRecordReply(record, body);
      if (!reply) throw unavailable();
      return reply;
    }
    const message = refusalMessage(body);
    if (message) {
      for (const entry of REFUSAL_MAP) {
        if (message.startsWith(entry.prefix)) {
          throw new UserVenueDoorError(message.slice(entry.prefix.length), entry.code, entry.status);
        }
      }
    }
    throw unavailable();
  }

  return {
    async assertLive(userId, owner) {
      const address = owner.trim().toLowerCase();
      const reply = await callProtocol(PROTOCOL_VENUE_WALLET_CHECK, { userId, address });
      if (!reply.live || reply.address.toLowerCase() !== address) throw unavailable();
    },
    async screenAddress(rawAddress) {
      const address = rawAddress.trim().toLowerCase();
      const reply = await callProtocol(PROTOCOL_VENUE_WALLET_SCREEN, { address });
      if (!reply.clear || reply.address.toLowerCase() !== address) throw unavailable();
    },
    async ownPqAccount(rawOwner) {
      const owner = rawOwner.trim().toLowerCase();
      const reply = await callProtocol(PROTOCOL_PQ_ACCOUNT_OF, { owner });
      if (reply.owner.toLowerCase() !== owner) throw unavailable();
      return reply.account;
    },
  };
}

const TrpcRefusal = z.object({ error: z.object({ message: z.string() }) });

function refusalMessage(body: unknown): string | null {
  const parsed = TrpcRefusal.safeParse(body);
  return parsed.success ? parsed.data.error.message : null;
}
