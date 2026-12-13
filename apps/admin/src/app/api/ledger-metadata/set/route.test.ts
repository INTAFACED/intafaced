import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as setMetadata } from './route';
import { POST as reconciliation } from '../../ledger-reconciliation/route';
import { treasuryToken } from '@/testing/recon-alert-fixtures.test-util';
import { configureFounderEnv, founderRequest, stubFounderFetch, TEST_FOUNDER_USER } from '@/testing/founder-request.test-util';

const FOUNDER_A = TEST_FOUNDER_USER;
const FOUNDER_B = '22222222-2222-4222-8222-222222222222';
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333';
const CONTROL_ID = '44444444-4444-4444-8444-444444444444';
let currentFounder = FOUNDER_A;
const call = (handler: (r: Request) => Promise<Response>, path: string, body: unknown, userId: string) => {
  currentFounder = userId;
  return handler(
    founderRequest(
      path,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      { userId, accessToken: `founder-access-${userId}` },
    ),
  );
};
const metadataSet = {
  accountId: ACCOUNT_ID,
  body: { key: 'desk', value: 'LOCAL TEST', reason: 'LOCAL TEST label the account', revision: 0 },
};
const controlUpdate = { action: 'update', body: { controlId: CONTROL_ID, reason: 'LOCAL TEST change the control' } };

const original = { ...process.env };
let fetchMock: ReturnType<typeof vi.fn<(url: string, init?: RequestInit) => Promise<Response>>>;
beforeEach(() => {
  configureFounderEnv('http://edge:4000');
  process.env.ADMIN_TREASURY_TOKEN = treasuryToken(FOUNDER_A);
  currentFounder = FOUNDER_A;
  fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
  stubFounderFetch((url, init) => fetchMock(url, init), { userId: () => currentFounder });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  process.env = { ...original };
});

describe('treasury writes go out only for the founder the treasury credential was issued to (#12765)', () => {
  it('founder B signed in on founder A’s credential: the metadata set refuses admin.treasury_holder_mismatch and sends nothing', async () => {
    const res = await call(setMetadata, '/api/ledger-metadata/set', metadataSet, FOUNDER_B);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'admin.treasury_holder_mismatch' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('founder B signed in on founder A’s credential: the reconciliation update refuses admin.treasury_holder_mismatch and sends nothing', async () => {
    const res = await call(reconciliation, '/api/ledger-reconciliation', controlUpdate, FOUNDER_B);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'admin.treasury_holder_mismatch' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a credential that names no founder refuses admin.treasury_holder_unreadable and sends nothing', async () => {
    process.env.ADMIN_TREASURY_TOKEN = 'opaque-treasury-token';
    for (const [handler, path, body] of [
      [setMetadata, '/api/ledger-metadata/set', metadataSet],
      [reconciliation, '/api/ledger-reconciliation', controlUpdate],
    ] as const) {
      const res = await call(handler, path, body, FOUNDER_A);
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: 'admin.treasury_holder_unreadable' });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('founder A, the holder, sends the metadata set on the treasury credential', async () => {
    fetchMock.mockResolvedValue(Response.json({ code: 'ledger.account_metadata_stale' }, { status: 409 }));
    const res = await call(setMetadata, '/api/ledger-metadata/set', metadataSet, FOUNDER_A.toUpperCase());
    expect(res.status).toBe(409);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`http://edge:4000/admin/ledger/accounts/${ACCOUNT_ID}/metadata/set`);
    expect((init as RequestInit).headers).toMatchObject({ authorization: `Bearer ${process.env.ADMIN_TREASURY_TOKEN}` });
  });
});
