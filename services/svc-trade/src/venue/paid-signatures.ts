import type { Principal } from '@intafaced/auth';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { trpcRecordReply, trpcRecordRequest } from '@intafaced/contracts/procedure-trpc';
import { PROTOCOL_EMBEDDED_WALLET_SPEND } from '@intafaced/contracts/protocol-wallet-procedures';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { z } from 'zod';
import { UserVenueDoorError } from './user-venue-door.js';

export interface PaidSignatureGate {
  /** `typedData`: exactly what will be signed. svc-protocol reads in it whether it only takes something away, which goes on when the share is used up. */
  spend(principal: Principal, address: string, action: { readonly key: string; readonly typedData: unknown }): Promise<void>;
}
/** Its numbers can be too big for JSON, and as text they are the same number. */
const written = (typedData: unknown): string =>
  JSON.stringify(typedData, (_, value: unknown) => (typeof value === 'bigint' ? String(value) : value));

const TIMEOUT_MS = 5_000;

const unavailable = () =>
  new UserVenueDoorError(
    'the beta could not check its monthly signing limit just now, so nothing was prepared and nothing will be signed; try again shortly',
    'trade.paid_signatures_unavailable',
    503,
  );

export interface PaidSignatureGateOptions {
  readonly s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
  readonly fetcher?: typeof fetch | undefined;
}

export function createPaidSignatureGate(protocolUrl: string, internalSecret: string, options: PaidSignatureGateOptions): PaidSignatureGate {
  const fetcher = options.fetcher ?? fetch;
  const sign = serviceCallSigner({
    service: 'svc-trade',
    audience: PROTOCOL_EMBEDDED_WALLET_SPEND.service,
    legacySecret: internalSecret,
    s2s: options.s2s,
  });
  return {
    async spend(principal, address, { key, typedData }) {
      const sent = trpcRecordRequest(PROTOCOL_EMBEDDED_WALLET_SPEND, protocolUrl, {
        userId: principal.userId,
        address,
        actionKey: key,
        json: written(typedData),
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
      for (const code of ['wallet.paid_signatures_spent: ', 'wallet.paid_signatures_gone: '])
        if (message?.startsWith(code)) throw new UserVenueDoorError(message.slice(code.length), 'trade.paid_signatures_spent', 429);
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
