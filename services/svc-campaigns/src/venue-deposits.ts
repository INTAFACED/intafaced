import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { trpcRecordReply, trpcRecordRequest } from '@intafaced/contracts/procedure-trpc';
import { PROTOCOL_VENUE_WALLET_STATUS } from '@intafaced/contracts/protocol-wallet-procedures';
import { z } from 'zod';

export interface VenueDepositSource {
  wallets(forwarded: Record<string, string>): Promise<string[] | null>;
  deposits(owner: string): Promise<VenueDepositRead | null>;
}

const amount = z.string().regex(/^\d+(\.\d+)?$/);
const depositSchema = z.object({
  depositRef: z.string().min(1),
  asset: z.string(),
  amount,
  status: z.enum(['confirming', 'credited', 'not_credited']),
  seenAt: z.string(),
});
const depositsSchema = z.object({ venueId: z.string(), asOf: z.string(), value: z.array(depositSchema.passthrough()) });

export type VenueDeposit = z.infer<typeof depositSchema>;
export interface VenueDepositRead {
  venueId: string;
  asOf: string;
  deposits: VenueDeposit[];
}

type Sign = (payload: string, request: { method: string; url: URL; contentType: string }) => Record<string, string>;

async function getJson(target: string, headers: Record<string, string>): Promise<unknown | null> {
  let response: Response;
  try {
    response = await fetch(target, {
      method: 'GET',
      headers: { 'content-type': 'application/json', ...headers },
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;
  try {
    return await response.json();
  } catch {
    return null;
  }
}

const signed = (target: string, sign: Sign) => sign('', { method: 'GET', url: new URL(target), contentType: 'application/json' });

export function createVenueDepositSource(options: {
  protocolUrl: string;
  tradeUrl: string;
  internalSecret: string;
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
}): VenueDepositSource {
  const protocol = options.protocolUrl.replace(/\/$/, '');
  const trade = options.tradeUrl.replace(/\/$/, '');
  const toTrade: Sign = serviceCallSigner({
    service: 'svc-campaigns',
    audience: 'svc-trade',
    legacySecret: options.internalSecret,
    s2s: options.s2s,
  });
  return {
    async wallets(forwarded) {
      if (Object.keys(forwarded).length === 0) return null;
      const body = await getJson(trpcRecordRequest(PROTOCOL_VENUE_WALLET_STATUS, protocol, undefined).url, forwarded);
      const status = trpcRecordReply(PROTOCOL_VENUE_WALLET_STATUS, body);
      if (status === null) return null;
      const live = status.connections.filter((c) => c.status !== 'blocked').map((c) => c.address.toLowerCase());
      return [...new Set(live)];
    },
    async deposits(owner) {
      const target = `${trade}/internal/venue/deposits?owner=${encodeURIComponent(owner)}`;
      const body = await getJson(target, signed(target, toTrade));
      const parsed = depositsSchema.safeParse(body);
      if (!parsed.success) return null;
      return { venueId: parsed.data.venueId, asOf: parsed.data.asOf, deposits: parsed.data.value };
    },
  };
}
