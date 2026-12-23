import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { z } from 'zod';

export interface VenueFill {
  readonly fillId: string;
  readonly venueAccount: string;
  readonly symbol: string;
  readonly quoteAsset: string;
  readonly notional: string;
  readonly builderFee: string;
  readonly feeAsset?: string;
  readonly filledAt: string;
}

export interface VenueFillSource {
  ourFills(userId: string, since: Date): Promise<{ venueId: string; asOf: string; fills: readonly VenueFill[] } | { unread: string }>;
}

const decimal = z.string().regex(/^-?\d+(\.\d+)?$/);
const fillsSchema = z.object({
  venueId: z.string().min(1),
  asOf: z.string(),
  value: z.array(
    z
      .object({
        fillId: z.string().min(1),
        venueAccount: z.string().min(1),
        symbol: z.string(),
        quoteAsset: z.string(),
        notional: decimal,
        builderFee: decimal,
        feeAsset: z.string().min(1).optional(),
        filledAt: z.string(),
      })
      .passthrough(),
  ),
});

export function createVenueFillSource(options: {
  tradeUrl: string;
  internalSecret: string;
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
  fetchFn?: typeof globalThis.fetch;
}): VenueFillSource {
  const trade = options.tradeUrl.replace(/\/$/, '');
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const sign = serviceCallSigner({
    service: 'svc-campaigns',
    audience: 'svc-trade',
    legacySecret: options.internalSecret,
    s2s: options.s2s,
  });
  return {
    async ourFills(userId, since) {
      const target = `${trade}/internal/venue/our-fills?userId=${encodeURIComponent(userId)}&since=${encodeURIComponent(since.toISOString())}`;
      let response: Response;
      try {
        response = await fetchFn(target, {
          method: 'GET',
          headers: {
            'content-type': 'application/json',
            ...sign('', { method: 'GET', url: new URL(target), contentType: 'application/json' }),
          },
          signal: AbortSignal.timeout(5_000),
        });
      } catch {
        return { unread: 'campaigns.fills_unread' };
      }
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (!response.ok) {
        const code = (body as { code?: unknown } | null)?.code;
        return { unread: typeof code === 'string' && /^[a-z_.]+$/.test(code) ? code : 'campaigns.fills_unread' };
      }
      const parsed = fillsSchema.safeParse(body);
      if (!parsed.success) return { unread: 'campaigns.fills_unread' };
      return { venueId: parsed.data.venueId, asOf: parsed.data.asOf, fills: parsed.data.value };
    },
  };
}
