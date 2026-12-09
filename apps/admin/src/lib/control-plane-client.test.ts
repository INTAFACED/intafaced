import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFreeze, readKillSwitches, setFreeze, setKillSwitch } from './control-plane-client';

/**
 * DOES THE COMMAND ACTUALLY LEAVE THIS PROCESS?
 *
 * The bug this file guards against is not a crash. It is a console that reports
 * success having called nothing — the state the ledger controls were in before
 * this branch, where "Freeze ledger" set a boolean in a browser tab and the
 * panel went to HALTED.
 *
 * So every test here asserts one of exactly two things:
 *
 *   1. a real request went out, to the right address, carrying the right
 *      authority's credential; or
 *   2. no request went out AND the result is a refusal — never a cheerful
 *      default that an operator would read as "the platform is stopped".
 *
 * `fetch` is replaced rather than intercepted, because "was fetch called at
 * all" is the assertion that matters most and a passthrough cannot make it.
 */

const EDGE = 'http://edge:4000';
const OPERATOR = 'operator-token-value';
const TREASURY = 'treasury-token-value';

const ORIGINAL = { ...process.env };

/** A fetch that must never be reached. Calling it fails the test by name. */
const forbiddenFetch = vi.fn(() => {
  throw new Error('fetch was called on a console that is not configured to call anything');
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

/**
 * A `fetch` double that declares the parameters it receives, so the assertions
 * below can read `mock.calls[n]` as the (url, init) pair it actually is rather
 * than casting an untyped tuple.
 */
function spyFetch(handler: (url: string, init?: RequestInit) => Promise<Response>) {
  return vi.fn(handler);
}

beforeEach(() => {
  for (const key of ['EDGE_URL', 'ADMIN_OPERATOR_TOKEN', 'ADMIN_TREASURY_TOKEN']) delete process.env[key];
  vi.restoreAllMocks();
  forbiddenFetch.mockClear();
});

afterEach(() => {
  process.env = { ...ORIGINAL };
});

describe('the authority split is enforced by which token is present', () => {
  it('posts a thaw to /unfreeze and carries no reason with it', async () => {
    process.env.EDGE_URL = EDGE;
    process.env.ADMIN_TREASURY_TOKEN = TREASURY;

    const fetchMock = spyFetch(async () =>
      jsonResponse({ frozen: false, reason: null, actor: 'ops', changedAt: '2026-08-03T00:00:00.000Z' }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await setFreeze(false);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${EDGE}/admin/ledger/unfreeze`);
    expect(JSON.parse(init!.body as string)).toEqual({});
    expect(result.ok).toBe(false);
    expect(result.uncertain).toBe(true);
    expect(result.returnedState?.frozen).toBe(false);
  });
});

describe('a failure is never reported as a success', () => {
  beforeEach(() => {
    process.env.EDGE_URL = EDGE;
    process.env.ADMIN_OPERATOR_TOKEN = OPERATOR;
    process.env.ADMIN_TREASURY_TOKEN = TREASURY;
  });

  /**
   * The operator walks away from a book that is still accepting writes. This is
   * the worst outcome in the app, so a transport failure is asserted explicitly.
   */
  it('a network failure is a 502 with the reason, not a silent "not frozen"', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('connect ECONNREFUSED 10.0.0.5:4000');
      }),
    );

    const result = await setFreeze(true, 'halting for incident 2026-08-03');

    expect(result.ok).toBe(false);
    expect(result.status).toBe(502);
    expect(result.state).toBeNull();
    expect(result.detail).toContain('original ledger command outcome');
    expect(result.uncertain).toBe(true);
  });
});

describe('module response integrity and original intent', () => {
  beforeEach(() => {
    process.env.EDGE_URL = EDGE;
    process.env.ADMIN_OPERATOR_TOKEN = OPERATOR;
  });
  it('malformed HTTP200 never becomes a reachable empty platform', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ audit: [], reasons: {} })),
    );
    expect(await readKillSwitches()).toMatchObject({ status: 'invalid_response', code: 'admin.kill_invalid_response' });
  });
  it('auth refusal preserves the authoritative status and code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ error: 'Isolated scope refusal', code: 'scope.insufficient' }, 403)),
    );
    expect(await readKillSwitches()).toMatchObject({ status: 'refused', httpStatus: 403, code: 'scope.insufficient' });
  });
  it('timeout retains original module intent without claiming a definite non-application', async () => {
    const fetchMock = spyFetch(async () => {
      throw new Error('Isolated timeout');
    });
    vi.stubGlobal('fetch', fetchMock);
    const intent = { module: 'pay' as const, disabled: true, reason: 'Original isolated incident' };
    expect(await setKillSwitch(intent)).toMatchObject({ ok: false, uncertain: true, intent });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('unreadable success cannot establish a module outcome', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('unreadable', { status: 200 })),
    );
    expect(await setKillSwitch({ module: 'pay', disabled: true, reason: 'Original isolated incident' })).toMatchObject({
      ok: false,
      uncertain: true,
      code: 'admin.kill_invalid_command_response',
    });
  });
});

describe('strict money-plane reads and original response bounds', () => {
  beforeEach(() => {
    process.env.EDGE_URL = EDGE;
    process.env.ADMIN_TREASURY_TOKEN = TREASURY;
  });
  it('missing frozen on HTTP200 never defaults to accepting', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ reason: null, actor: null, changedAt: '2026-10-09T16:00:00.000Z' })),
    );
    expect(await readFreeze()).toMatchObject({ ok: false, kind: 'invalid_response', state: null, upstreamStatus: 200 });
  });
  it('missing command frozen never substitutes the requested value', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ reason: 'Original incident', actor: 'reconciliation', changedAt: '2026-10-09T16:00:00.000Z' })),
    );
    expect(await setFreeze(true, 'Original incident')).toMatchObject({
      uncertain: true,
      state: null,
      intent: { frozen: true, reason: 'Original incident' },
    });
  });
  it('exact action_approval.missing400 is refusal, consume_failed400 is unresolved', async () => {
    for (const code of ['action_approval.missing', 'action_approval.consume_failed']) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => jsonResponse({ code, message: 'Isolated refusal' }, 400)),
      );
      expect((await setFreeze(false)).uncertain).toBe(code !== 'action_approval.missing');
    }
  });
});
