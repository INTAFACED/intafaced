import { describe, expect, it } from 'vitest';
import { isS2sPath, readyRoutes, resolve, resolveUpstreamBase, UPSTREAMS } from './routes.js';

describe('route resolution', () => {






  it('sends only the stream-token path to identity, at the same path, as part of trade (J-developer-09 #2)', () => {
    const token = resolve('/api/v1/stream/token');
    expect(token?.upstream.envVar).toBe('IDENTITY_URL');
    expect(token?.upstream.module).toBe('trade');
    expect(token?.path).toBe('/api/v1/stream/token');
    expect(resolve('/api/v1/stream')?.upstream.envVar).toBe('TRADE_URL');
    expect(resolve('/api/v1/stream/tokens')?.upstream.envVar).toBe('TRADE_URL');
  });






});

describe('service /internal/ is not a public path', () => {

  it('resolves pay/identity/token/academy/support internals to a service remainder', () => {
    for (const path of [
      '/api/pay/internal/jobs/run-due-subscriptions',
      '/api/identity/internal/rank/u/perks',
      '/api/token/internal/emissions/mint-next',
      '/api/academy/internal/anything',
      '/api/support/internal/anything',
    ]) {
      const r = resolve(path);
      expect(r, path).not.toBeNull();
      expect(isS2sPath(r!.path), path).toBe(true);
    }
  });

});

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
