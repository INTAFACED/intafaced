import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as setMetadata } from './route';
import { POST as reconciliation } from '../../ledger-reconciliation/route';
import { treasuryToken } from '@/testing/recon-alert-fixtures.test-util';

/**
 * A treasury write goes out on the console's one treasury credential, and svc-ledger records that credential's holder
 * as the founder who made the change. With the credential issued to founder A and founder B signed in, the metadata set and
 * the reconciliation update refuse `admin.treasury_holder_mismatch` and send nothing; founder A's own write goes out.
 */

const auth = vi.hoisted(() => ({ authorize: vi.fn<() => Promise<unknown>>() }));
vi.mock('@/lib/founder-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/founder-session')>()),
  authorizeAdminRequest: auth.authorize,
}));

const FOUNDER_A = '11111111-1111-4111-8111-111111111111';
const FOUNDER_B = '22222222-2222-4222-8222-222222222222';
const ACCOUNT_ID = '33333333-3333-4333-8333-333333333333';
const CONTROL_ID = '44444444-4444-4444-8444-444444444444';
const signedInAs = (userId: string) => ({
  session: { userId, accessToken: `founder-access-${userId}` },
  config: { origin: 'https://admin.example', edgeUrl: 'http://edge:4000', key: Buffer.alloc(32, 1) },
});
const call = (handler: (r: Request) => Promise<Response>, path: string, body: unknown) =>
  handler(
    new Request(`https://admin.example${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
const metadataSet = {
  accountId: ACCOUNT_ID,
  body: { key: 'desk', value: 'LOCAL TEST', reason: 'LOCAL TEST label the account', revision: 0 },
};
const controlUpdate = { action: 'update', body: { controlId: CONTROL_ID, reason: 'LOCAL TEST change the control' } };

const original = { ...process.env };
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  process.env.EDGE_URL = 'http://edge:4000';
  process.env.ADMIN_TREASURY_TOKEN = treasuryToken(FOUNDER_A);
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  auth.authorize.mockReset();
  process.env = { ...original };
});

describe('treasury writes go out only for the founder the treasury credential was issued to (#12765)', () => {
  it('founder B signed in on founder A’s credential: the metadata set refuses admin.treasury_holder_mismatch and sends nothing', async () => {
    auth.authorize.mockResolvedValue(signedInAs(FOUNDER_B));
    const res = await call(setMetadata, '/api/ledger-metadata/set', metadataSet);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'admin.treasury_holder_mismatch' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('founder B signed in on founder A’s credential: the reconciliation update refuses admin.treasury_holder_mismatch and sends nothing', async () => {
    auth.authorize.mockResolvedValue(signedInAs(FOUNDER_B));
    const res = await call(reconciliation, '/api/ledger-reconciliation', controlUpdate);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: 'admin.treasury_holder_mismatch' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a credential that names no founder refuses admin.treasury_holder_unreadable and sends nothing', async () => {
    process.env.ADMIN_TREASURY_TOKEN = 'opaque-treasury-token';
    auth.authorize.mockResolvedValue(signedInAs(FOUNDER_A));
    for (const [handler, path, body] of [
      [setMetadata, '/api/ledger-metadata/set', metadataSet],
      [reconciliation, '/api/ledger-reconciliation', controlUpdate],
    ] as const) {
      const res = await call(handler, path, body);
      expect(res.status).toBe(403);
      expect(await res.json()).toMatchObject({ code: 'admin.treasury_holder_unreadable' });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('founder A, the holder, sends the metadata set on the treasury credential', async () => {
    auth.authorize.mockResolvedValue(signedInAs(FOUNDER_A.toUpperCase()));
    fetchMock.mockResolvedValue(Response.json({ code: 'ledger.account_metadata_stale' }, { status: 409 }));
    const res = await call(setMetadata, '/api/ledger-metadata/set', metadataSet);
    expect(res.status).toBe(409);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`http://edge:4000/admin/ledger/accounts/${ACCOUNT_ID}/metadata/set`);
    expect((init as RequestInit).headers).toMatchObject({ authorization: `Bearer ${process.env.ADMIN_TREASURY_TOKEN}` });
  });
});
