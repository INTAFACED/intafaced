import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { serviceAuthHeaders } from '@intafaced/contracts/service-auth';
import { MERCHANT_WATCH_METRICS_PATH, registerMerchantWatchMetricsRoutes } from './merchant-watch-metrics-routes.js';

const INTERNAL_SECRET = 'a-pay-merchant-watch-metrics-internal-secret';

describe('the merchant watch read', () => {
  it('refuses a call whose body is not bound to its signature only where binding is required', async () => {
    for (const [bodyBind, refused] of [
      [undefined, false],
      ['accept-both', false],
      ['require', true],
    ] as const) {
      const app = Fastify({ logger: false });
      registerMerchantWatchMetricsRoutes(app, { internalSecret: INTERNAL_SECRET, ...(bodyBind ? { bodyBind } : {}) });
      await app.ready();
      const res = await app.inject({
        method: 'GET',
        url: MERCHANT_WATCH_METRICS_PATH,
        headers: serviceAuthHeaders('svc-cron', INTERNAL_SECRET),
      });
      expect(res.statusCode === 401, `merchant watch, bodyBind ${bodyBind ?? 'default'}`).toBe(refused);
      await app.close();
    }
  });
});
