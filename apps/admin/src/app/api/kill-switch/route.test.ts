import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';
import { configureFounderEnv, founderRequest, stubFounderFetch } from '@/testing/founder-request.test-util';

const original = { ...process.env };

const get = () => GET(founderRequest('/api/kill-switch'));

beforeEach(() => {
  configureFounderEnv('http://isolated-edge:4000');
  process.env.ADMIN_OPERATOR_TOKEN = 'isolated-operator-token';
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  process.env = { ...original };
});

describe('kill-switch GET keeps the BFF boundary and typed read refusal', () => {
  it('forwards authoritative read403 while never making a mutation', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json({ error: 'Isolated scope refusal', code: 'scope.insufficient' }, { status: 403 }),
    );
    stubFounderFetch(fetchMock);
    const response = await get();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ status: 'refused', code: 'scope.insufficient', httpStatus: 403 });
    expect(fetchMock).toHaveBeenCalledWith('http://isolated-edge:4000/admin/kill-switches', expect.objectContaining({ cache: 'no-store' }));
  });
  it('malformed edge200 propagates a typed unusable read and never an observed zero', async () => {
    stubFounderFetch(vi.fn(async () => Response.json({})));
    const response = await get();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ status: 'invalid_response', code: 'admin.kill_invalid_response' });
  });
});
