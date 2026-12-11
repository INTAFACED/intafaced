import { serviceAuthHeadersForBody } from './service-auth.js';
import {
  tradeVenueActivityInputSchema,
  tradeVenueActivitySchema,
  type TradeVenueActivityPort,
  type TradeVenueActivityResult,
} from './trade-venue-activity.js';

const UNAVAILABLE: TradeVenueActivityResult = { state: 'unavailable', code: 'trade.venue_activity_unavailable' };

export function createTradeVenueActivityClient(options: {
  tradeUrl?: string;
  secret?: string;
  fetcher?: typeof fetch;
  timeoutMs?: number;
}): TradeVenueActivityPort {
  let endpoint: string | null = null;
  try {
    const url = new URL(options.tradeUrl ?? '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    endpoint = `${url.href.replace(/\/$/, '')}/trpc/venue.ownActivity`;
  } catch {
  }
  return {
    async read(raw) {
      if (endpoint === null || !options.secret || options.secret.length < 32) return UNAVAILABLE;
      const parsed = tradeVenueActivityInputSchema.safeParse(raw);
      if (!parsed.success) return UNAVAILABLE;
      const body = JSON.stringify(parsed.data);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 5000);
      try {
        const response = await (options.fetcher ?? fetch)(endpoint, {
          method: 'POST',
          redirect: 'error',
          signal: controller.signal,
          headers: {
            'content-type': 'application/json',
            'cache-control': 'no-store',
            ...serviceAuthHeadersForBody('svc-tax', options.secret, body),
          },
          body,
        });
        if (!response.ok) return UNAVAILABLE;
        const envelope: unknown = await response.json();
        if (!envelope || typeof envelope !== 'object' || !('result' in envelope)) return UNAVAILABLE;
        const answer = tradeVenueActivitySchema.safeParse((envelope as { result?: { data?: unknown } }).result?.data);
        return answer.success ? answer.data : UNAVAILABLE;
      } catch {
        return UNAVAILABLE;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
