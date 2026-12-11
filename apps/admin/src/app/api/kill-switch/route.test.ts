import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';

const gate = vi.hoisted(() => ({
  bff: vi.fn<() => Promise<Response | null>>(async () => null),
  session: vi.fn<() => Promise<unknown>>(),
}));
vi.mock('@/lib/admin-bff-gate', () => ({ adminBffGate: gate.bff, adminBffSession: gate.session }));

const FOUNDER = '11111111-1111-4111-8111-111111111111';
const founderCtx = {
  session: {
    userId: FOUNDER,
    accessToken: 'founder-access-token',
    refreshToken: 'r',
    expiresAt: '2030-01-01T00:00:00.000Z',
    issuedAt: '2026-01-01T00:00:00.000Z',
    csrf: 'c'.repeat(43),
  },
  config: { origin: 'https://admin.example', edgeUrl: 'http://isolated-edge:4000', key: Buffer.alloc(32, 1) },
};
const original = { ...process.env };

const get = () => GET(new Request('http://admin.example/api/kill-switch'));

beforeEach(() => {
  process.env.EDGE_URL = 'http://isolated-edge:4000';
  process.env.ADMIN_OPERATOR_TOKEN = 'isolated-operator-token';
  gate.session.mockResolvedValue(founderCtx);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  process.env = { ...original };
  vi.unstubAllGlobals();
  gate.bff.mockReset();
  gate.bff.mockResolvedValue(null);
  gate.session.mockReset();
});

describe('kill-switch GET keeps the BFF boundary and typed read refusal', () => {
  it('forwards authoritative read403 while never making a mutation', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      Response.json({ error: 'Isolated scope refusal', code: 'scope.insufficient' }, { status: 403 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const response = await get();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ status: 'refused', code: 'scope.insufficient', httpStatus: 403 });
    expect(fetchMock).toHaveBeenCalledWith('http://isolated-edge:4000/admin/kill-switches', expect.objectContaining({ cache: 'no-store' }));
  });
  it('malformed edge200 propagates a typed unusable read and never an observed zero', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({})),
    );
    const response = await get();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ status: 'invalid_response', code: 'admin.kill_invalid_response' });
  });
});


