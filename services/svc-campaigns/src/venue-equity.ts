import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { z } from 'zod';

export interface EquitySource {
  equity(userId: string, asset: string): Promise<{ venueId: string; asOf: string; equity: string } | { unread: string }>;
}

const EQUITY_UNREAD = 'campaigns.equity_unread';

const equitySchema = z.object({
  venueId: z.string().min(1),
  asset: z.string(),
  asOf: z.string().datetime({ offset: true }),
  equity: z.string().regex(/^-?\d+(\.\d+)?$/),
});

export function createEquitySource(options: {
  tradeUrl: string;
  internalSecret: string;
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
  fetchFn?: typeof globalThis.fetch;
}): EquitySource {
  const trade = options.tradeUrl.replace(/\/$/, '');
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const sign = serviceCallSigner({
    service: 'svc-campaigns',
    audience: 'svc-trade',
    legacySecret: options.internalSecret,
    s2s: options.s2s,
  });
  return {
    async equity(userId, asset) {
      const target = `${trade}/internal/venue/equity?userId=${encodeURIComponent(userId)}&asset=${encodeURIComponent(asset)}`;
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
        return { unread: EQUITY_UNREAD };
      }
      let body: unknown = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }
      if (!response.ok) {
        const code = (body as { code?: unknown } | null)?.code;
        return { unread: typeof code === 'string' && /^[a-z_.]+$/.test(code) ? code : EQUITY_UNREAD };
      }
      const parsed = equitySchema.safeParse(body);
      if (!parsed.success || parsed.data.asset !== asset) return { unread: EQUITY_UNREAD };
      return { venueId: parsed.data.venueId, asOf: parsed.data.asOf, equity: parsed.data.equity };
    },
  };
}
