import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from './route';
import { type DeskRequest } from '@/lib/desk/approval-packet';
import { treasuryToken } from '@/testing/recon-alert-fixtures.test-util';

const gate = vi.hoisted(() => ({
  bff: vi.fn<() => Promise<Response | null>>(async () => null),
  session: vi.fn<() => Promise<unknown>>(),
}));
vi.mock('@/lib/admin-bff-gate', () => ({ adminBffGate: gate.bff, adminBffSession: gate.session }));

const FOUNDER = '11111111-1111-4111-8111-111111111111';
const TREASURY = treasuryToken(FOUNDER);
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
const VERSION = '2026-10-17 03:00:00.123456+00';
const freeze: DeskRequest = { kind: 'ledger.freeze', reason: 'reconciliation mismatch on USD', version: VERSION };
const post = (body: unknown) =>
  POST(
    new Request('http://admin.example/api/ledger-freeze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
const get = () => GET(new Request('http://admin.example/api/ledger-freeze'));
const record = (frozen: boolean, extra: Record<string, unknown> = {}) => ({
  frozen,
  reason: frozen ? (freeze.kind === 'ledger.freeze' ? freeze.reason : null) : null,
  actor: 'operator',
  changedAt: '2026-10-17T03:00:00.000Z',
  ...extra,
});

beforeEach(() => {
  process.env.EDGE_URL = 'http://isolated-edge:4000';
  process.env.ADMIN_TREASURY_TOKEN = TREASURY;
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

describe('ledger GET', () => {
  it('malformed 2xx read becomes 502 rather than default not-frozen', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({})),
    );
    const res = await get();
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ kind: 'invalid_response', state: null, upstreamStatus: 200 });
  });
});


describe('ledger POST runs the two-founder steps', () => {

  it('executing a freeze sends the trimmed reason and the approval ids to the edge with the treasury credential', async () => {
    const fn = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ ...record(true), confirmOperatorId: 'checker' }));
    vi.stubGlobal('fetch', fn);
    const res = await post({
      step: 'execute',
      request: { ...freeze, reason: '  reconciliation mismatch on USD  ' },
      confirm: 'FREEZE LEDGER',
      approvalId: 'appr_1',
      operationId: 'op_1',
    });
    expect(await res.json()).toMatchObject({ ok: true, step: 'execute' });
    const [url, init] = fn.mock.calls[0]!;
    expect(url).toBe('http://isolated-edge:4000/admin/ledger/freeze');
    expect((init!.headers as Record<string, string>).authorization).toBe(`Bearer ${TREASURY}`);
    expect(JSON.parse(init!.body as string)).toEqual({
      reason: 'reconciliation mismatch on USD',
      approvalId: 'appr_1',
      operationId: 'op_1',
    });
    expect(JSON.stringify(init)).not.toContain('founder-access-token');
  });






});
