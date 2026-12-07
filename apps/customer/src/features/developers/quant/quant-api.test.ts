import { describe, expect, it } from 'vitest';
import { QUANT_API_ENDPOINTS } from './quant-api-endpoints';

// The strategy API reference (J-algo-dev-14) names the procedures svc-quant serves a key, each under its scope. The same
// table is asserted on svc-quant's side (`QUANT_KEY_API`, services/svc-quant/src/key-api/key-api.test.ts), and the
// journey reads both through the running app.
describe('strategy API reference', () => {
  it('names no deploy endpoint', () => {
    expect(
      QUANT_API_ENDPOINTS.filter((row) => /deploy/.test(row.path) || (row.path === '/api/v1/quant/live-runs' && row.method === 'POST')),
    ).toEqual([]);
  });
});
