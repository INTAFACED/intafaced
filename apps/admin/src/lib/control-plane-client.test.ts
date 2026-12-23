import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setKillSwitch } from './control-plane-client';

const EDGE = 'http://edge:4000';
const OPERATOR = 'operator-token-value';

const ORIGINAL = { ...process.env };

const forbiddenFetch = vi.fn(() => {
  throw new Error('fetch was called on a console that is not configured to call anything');
});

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

describe('module response integrity and original intent', () => {
  beforeEach(() => {
    process.env.EDGE_URL = EDGE;
    process.env.ADMIN_OPERATOR_TOKEN = OPERATOR;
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
});
