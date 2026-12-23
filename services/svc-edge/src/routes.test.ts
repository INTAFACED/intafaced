import { describe, expect, it } from 'vitest';
import { readyRoutes, resolveUpstreamBase, UPSTREAMS } from './routes.js';

describe('unwired upstreams refuse in staging/prod, fall back in dev', () => {
  const pay = UPSTREAMS.find((u) => u.prefix === '/api/pay')!;

  it('refuses an upstream EDGE_UPSTREAMS_OFF names as unwired in every APP_ENV, even with its URL set (#11075)', () => {
    const env = (name: string) =>
      name === 'EDGE_UPSTREAMS_OFF' ? 'P2P_URL, PAY_URL' : name === 'PAY_URL' ? 'http://pay.internal:4006' : undefined;
    for (const appEnv of ['dev', 'test', 'staging', 'prod']) expect(resolveUpstreamBase(pay, env, appEnv)).toEqual({ unwired: true });
    const bank = UPSTREAMS.find((u) => u.prefix === '/api/bank')!;
    expect(resolveUpstreamBase(bank, env, 'dev')).toEqual({ base: 'http://localhost:4009' });
    const table = Object.fromEntries(readyRoutes(env).map((r) => [r.prefix, r]));
    expect(table['/api/pay']?.configured).toBe(false);
    expect(resolveUpstreamBase(pay, (name) => (name === 'EDGE_UPSTREAMS_OFF' ? 'PAY_URLX' : undefined), 'dev')).toEqual({
      base: 'http://localhost:4006',
    });
  });
});
