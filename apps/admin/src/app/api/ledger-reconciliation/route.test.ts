import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONTROL_ID } from '@/lib/ledger/reconciliation-fixtures.test-util';
import { POST } from './route';
import { treasuryToken } from '@/testing/recon-alert-fixtures.test-util';
import { configureFounderEnv, founderRequest, stubFounderFetch, TEST_FOUNDER_USER } from '@/testing/founder-request.test-util';

const FOUNDER_B = '22222222-2222-4222-8222-222222222222';
const original = { ...process.env };
const update = (userId: string) =>
  POST(
    founderRequest(
      '/api/ledger-reconciliation',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'update', body: { controlId: CONTROL_ID, reason: 'LOCAL TEST change the control' } }),
      },
      { userId, accessToken: `founder-access-${userId}` },
    ),
  );

beforeEach(() => {
  configureFounderEnv('http://isolated-edge:4000');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  process.env = { ...original };
});

describe('a control changes only on the treasury credential of the founder who is signed in', () => {
  // Catches: founder B's change going out as founder A (#12765); the run route checks its holder on a path of its own.
  it.each([
    ['admin.treasury_holder_mismatch', treasuryToken(TEST_FOUNDER_USER), FOUNDER_B],
    ['admin.treasury_holder_unreadable', 'opaque-treasury-token', TEST_FOUNDER_USER],
  ])('refuses with %s and sends nothing', async (code, credential, signedIn) => {
    process.env.ADMIN_TREASURY_TOKEN = credential;
    const sent = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({}));
    stubFounderFetch(sent, { userId: () => signedIn });
    const res = await update(signedIn);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code });
    expect(sent).not.toHaveBeenCalled();
  });
});
