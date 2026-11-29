import type { Principal } from '@intafaced/auth';
import { forwardedPrincipalHeaders } from '@intafaced/contracts/edge';
import { trpcRecordReply, trpcRecordRequest } from '@intafaced/contracts/procedure-trpc';
import { PROTOCOL_EMBEDDED_WALLET_SPEND } from '@intafaced/contracts/protocol-wallet-procedures';
import { z } from 'zod';
import { UserVenueDoorError } from './user-venue-door.js';

/**
 * The monthly ceiling on signatures at the owner's paid wallet provider, as svc-trade meets it: before the door prepares
 * anything the person's own wallet signs, it asks svc-protocol's `embeddedWallet.spend`, as that person, which counts the
 * signature when the wallet is the person's at the paid provider and refuses past the month's ceiling. Nothing is
 * prepared, stored or sent on a refusal, and an answer that cannot be read refuses too.
 */
export interface PaidSignatureGate {
  spend(principal: Principal, address: string, key: string): Promise<void>;
}

const TIMEOUT_MS = 5_000;

const requestsOf = new WeakMap<Principal, Record<string, string>>();

/**
 * Keeps the edge-signed principal headers a request's principal came with, so a prepare deep inside the door asks
 * svc-protocol as that same person. private-rest.ts calls it where every REST principal is read.
 */
export function rememberRequestPrincipal(principal: Principal, ctx: Parameters<typeof forwardedPrincipalHeaders>[0]): void {
  const headers = forwardedPrincipalHeaders(ctx);
  if (Object.keys(headers).length > 0) requestsOf.set(principal, headers);
}

const unavailable = () =>
  new UserVenueDoorError(
    'the beta could not check its monthly signing limit just now, so nothing was prepared and nothing will be signed; try again shortly',
    'trade.paid_signatures_unavailable',
    503,
  );

/** The gate over svc-protocol at `protocolUrl`. */
export function createPaidSignatureGate(protocolUrl: string, fetcher: typeof fetch = fetch): PaidSignatureGate {
  return {
    async spend(principal, address, key) {
      const forwarded = requestsOf.get(principal);
      if (!forwarded) throw unavailable();
      const sent = trpcRecordRequest(PROTOCOL_EMBEDDED_WALLET_SPEND, protocolUrl, { address, actionKey: key });
      let res: Response;
      try {
        res = await fetcher(sent.url, {
          method: sent.method,
          headers: { 'content-type': 'application/json', ...forwarded },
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
        if (!trpcRecordReply(PROTOCOL_EMBEDDED_WALLET_SPEND, body)) throw unavailable();
        return;
      }
      const message = refusalMessage(body);
      if (message?.startsWith('wallet.paid_signatures_spent: '))
        throw new UserVenueDoorError(message.slice('wallet.paid_signatures_spent: '.length), 'trade.paid_signatures_spent', 429);
      if (message?.startsWith('wallet.paid_signature_ceiling_unset: '))
        throw new UserVenueDoorError(
          message.slice('wallet.paid_signature_ceiling_unset: '.length),
          'trade.paid_signature_ceiling_unset',
          503,
        );
      throw unavailable();
    },
  };
}

const TrpcRefusal = z.object({ error: z.object({ message: z.string() }) });

function refusalMessage(body: unknown): string | null {
  const parsed = TrpcRefusal.safeParse(body);
  return parsed.success ? parsed.data.error.message : null;
}
