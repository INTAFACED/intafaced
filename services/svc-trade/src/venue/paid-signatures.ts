import type { Principal } from '@intafaced/auth';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { trpcRecordReply, trpcRecordRequest } from '@intafaced/contracts/procedure-trpc';
import { PROTOCOL_EMBEDDED_WALLET_SPEND } from '@intafaced/contracts/protocol-wallet-procedures';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { z } from 'zod';
import { UserVenueDoorError } from './user-venue-door.js';

/**
 * The monthly ceiling on signatures at the owner's paid wallet provider, as svc-trade meets it: before the door prepares
 * anything the person's own wallet signs, it asks svc-protocol's service-only `embeddedWallet.spend`, signed as
 * `svc-trade`, which counts the signature when the wallet is the person's at the paid provider and refuses past the
 * person's monthly share or the shared monthly ceiling. Nothing is prepared, stored or sent on a refusal, and an answer
 * that cannot be read refuses too.
 */
export interface PaidSignatureGate {
  spend(principal: Principal, address: string, key: string): Promise<void>;
}

const TIMEOUT_MS = 5_000;

const unavailable = () =>
  new UserVenueDoorError(
    'the beta could not check its monthly signing limit just now, so nothing was prepared and nothing will be signed; try again shortly',
    'trade.paid_signatures_unavailable',
    503,
  );

export interface PaidSignatureGateOptions {
  readonly s2s?: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
  readonly fetcher?: typeof fetch | undefined;
}

/** The gate over svc-protocol at `protocolUrl`, authenticated as `svc-trade`. */
export function createPaidSignatureGate(
  protocolUrl: string,
  internalSecret: string,
  options: PaidSignatureGateOptions = {},
): PaidSignatureGate {
  const fetcher = options.fetcher ?? fetch;
  const sign = serviceCallSigner({
    service: 'svc-trade',
    audience: PROTOCOL_EMBEDDED_WALLET_SPEND.service,
    legacySecret: internalSecret,
    s2s: options.s2s,
  });
  return {
    async spend(principal, address, key) {
      const sent = trpcRecordRequest(PROTOCOL_EMBEDDED_WALLET_SPEND, protocolUrl, {
        userId: principal.userId,
        address,
        actionKey: key,
      });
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
