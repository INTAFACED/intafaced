import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminSessionErrorResponse, founderEdgeCall, deviceAuthorisationOf, upstreamCodeOf, type AdminSessionConfig } from './founder-session.js';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ORIGIN = 'https://admin.example.test';
const EDGE = 'https://edge.example.test';
const ACCESS = 'real-user-access-token';

function config(overrides: Partial<AdminSessionConfig> = {}): AdminSessionConfig {
  return { origin: ORIGIN, edgeUrl: EDGE, key: Buffer.alloc(32, 7), ...overrides };
}




afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('founder admin session security boundaries', () => {














  it('keeps the service typed code on a refusal and sends it to the browser', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ error: { json: { message: 'ops.crm.storage_unconfigured', code: -32603, data: { httpStatus: 412 } } } }),
            {
              status: 412,
            },
          ),
      ),
    );
    const refused = await founderEdgeCall(config(), 'ops', 'outreach.metrics', 'GET', {}, ACCESS).catch((error: unknown) => error);
    expect(refused).toMatchObject({ code: 'admin.upstream_refused', status: 412, upstream: 'ops.crm.storage_unconfigured' });
    expect(await adminSessionErrorResponse(refused).json()).toEqual({
      code: 'admin.upstream_refused',
      upstream: 'ops.crm.storage_unconfigured',
    });
  });



  it("reads identity's typed code from the formatter's `data.cause.code`, beside a message in prose", async () => {
    const waiting = { flowId: USER_ID, secret: 's'.repeat(43), expiresAt: '2026-10-10T12:10:00.000Z', mailed: false };
    const body = {
      error: {
        message: 'This device has not been used to sign in to this account before. Approve it to continue.',
        code: -32003,
        data: {
          code: 'FORBIDDEN',
          httpStatus: 403,
          path: 'auth.login',
          cause: { code: 'auth.device_authorisation_required' },
          deviceAuthorisation: waiting,
        },
      },
    };
    expect(upstreamCodeOf(body)).toBe('auth.device_authorisation_required');
    expect(deviceAuthorisationOf(body)).toEqual(waiting);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(body), { status: 403 })),
    );
    const refused = await founderEdgeCall(config(), 'identity', 'auth.login', 'POST', {}, undefined, { userAgent: null }).catch(
      (error: unknown) => error,
    );
    expect(await adminSessionErrorResponse(refused).json()).toEqual({
      code: 'admin.authority_refused',
      upstream: 'auth.device_authorisation_required',
      deviceAuthorisation: waiting,
    });
    expect(upstreamCodeOf({ error: { message: 'That code is not valid.', data: { cause: { code: 'auth.code_invalid' } } } })).toBe(
      'auth.code_invalid',
    );
    expect(upstreamCodeOf({ error: { data: { cause: { code: 'refused for user 3faadae7' } } } })).toBeNull();
  });

  it('never forwards free text from a service as a code', () => {
    expect(upstreamCodeOf({ error: { json: { message: 'Something went wrong for user 3faadae7' } } })).toBeNull();
    expect(upstreamCodeOf({ message: 'refused [ops.crm.revision_conflict] later' })).toBe('ops.crm.revision_conflict');
    expect(upstreamCodeOf(null)).toBeNull();
  });
});

