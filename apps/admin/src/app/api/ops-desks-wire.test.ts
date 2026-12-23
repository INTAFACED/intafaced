import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as bank from './bank-ops/route';
import { configureFounderEnv, founderRequest, stubFounderFetch } from '@/testing/founder-request.test-util';

const ok = (data: unknown) => Response.json({ result: { data } });
const get = (path: string) => founderRequest(path);

beforeEach(() => {
  configureFounderEnv('http://edge:4000');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const POOL = {
  id: '0b5f6a3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b',
  assetId: 'USDC',
  kind: 'flexible',
  name: 'Flexible USDC',
  aprBps: 450,
  termDays: null,
  minDeposit: '10',
};

describe('bank desk', () => {
  it('a service that answers in a drifted shape fails that read alone', async () => {
    stubFounderFetch(
      vi.fn(async (url: string) =>
        url.includes('/earn.pools') ? ok([{ ...POOL, aprBps: '450' }]) : ok({ ok: true, service: 'svc-bank' }),
      ),
    );
    const json = await (await bank.GET(get('/api/bank-ops'))).json();
    expect(json.reads['bank.pools'].part).toMatchObject({ kind: 'failed', message: expect.stringContaining('shape') });
    expect(json.reads['bank.health'].part).toMatchObject({ kind: 'ok' });
  });
});
