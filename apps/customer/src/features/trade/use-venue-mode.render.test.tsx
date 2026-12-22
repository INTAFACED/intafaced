// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authoredRefusal, type ApiResult } from '../../shared/api';
import type { VenueStatus } from './venue-api';
import { useVenueMode, type VenueMode } from './use-venue-mode';
import { TestSessionProvider } from '../session';

const venueStatus = vi.fn<(signal?: AbortSignal) => Promise<ApiResult<VenueStatus>>>();
const rest = (path: string, _schema: unknown, options: { signal?: AbortSignal } = {}) => {
  if (path === '/venue/status') return venueStatus(options.signal);
  throw new Error(`unexpected ${path}`);
};
const session = { userId: 'u1' as string | null, api: { rest } };

const VENUE_UP: VenueStatus = {
  enabled: true,
  available: true,
  venue: { id: 'test-venue', displayName: 'TEST venue', proofLevel: 'simulator' },
  test: true,
  label: 'TEST',
  chainId: 84532,
  builder: null,
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
let latest: VenueMode | undefined;

function Probe({ skip = false }: { skip?: boolean }) {
  latest = useVenueMode(skip);
  return null;
}

const flush = () => act(async () => void (await Promise.resolve()));

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  latest = undefined;
  session.userId = 'u1';
  venueStatus.mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('useVenueMode', () => {
  it('stays checking on a transient unreachable read, never off, then switches on when a retry answers (#12857)', async () => {
    venueStatus
      .mockResolvedValueOnce(authoredRefusal('unreachable', { key: 'serviceUnreachable' }))
      .mockResolvedValueOnce({ ok: true, data: VENUE_UP });

    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Probe />
        </TestSessionProvider>,
      ),
    );
    await flush();

    expect(venueStatus).toHaveBeenCalledTimes(1);
    expect(latest).toEqual({ mode: 'checking', retrying: true });

    await act(async () => void vi.advanceTimersByTime(999));
    expect(venueStatus).toHaveBeenCalledTimes(1);

    await act(async () => void vi.advanceTimersByTime(1));
    await flush();

    expect(venueStatus).toHaveBeenCalledTimes(2);
    expect(latest).toMatchObject({ mode: 'on', status: VENUE_UP });
  });

  it('backs off (1s, 2s, 4s, 8s, 15s), then keeps reading every 15s, never off, and opens when the service answers (#13000)', async () => {
    const transient = authoredRefusal('unreachable', { key: 'gatewayUnreachable' }, 503);
    venueStatus.mockResolvedValue(transient);

    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Probe />
        </TestSessionProvider>,
      ),
    );
    await flush();
    expect(venueStatus).toHaveBeenCalledTimes(1);
    expect(latest).toEqual({ mode: 'checking', retrying: true });

    for (const [index, wait] of [1_000, 2_000, 4_000, 8_000, 15_000].entries()) {
      await act(async () => void vi.advanceTimersByTime(wait - 1));
      expect(venueStatus).toHaveBeenCalledTimes(index + 1);
      await act(async () => void vi.advanceTimersByTime(1));
      await flush();
      expect(venueStatus).toHaveBeenCalledTimes(index + 2);
      expect(latest).toEqual({ mode: 'checking', retrying: true });
    }

    for (let calls = 7; calls <= 10; calls += 1) {
      await act(async () => void vi.advanceTimersByTime(14_999));
      expect(venueStatus).toHaveBeenCalledTimes(calls - 1);
      await act(async () => void vi.advanceTimersByTime(1));
      await flush();
      expect(venueStatus).toHaveBeenCalledTimes(calls);
      expect(latest).toEqual({ mode: 'checking', retrying: true });
    }

    venueStatus.mockResolvedValue({ ok: true, data: VENUE_UP });
    await act(async () => void vi.advanceTimersByTime(15_000));
    await flush();
    expect(venueStatus).toHaveBeenCalledTimes(11);
    expect(latest).toMatchObject({ mode: 'on', status: VENUE_UP });

    await act(async () => void vi.advanceTimersByTime(300_000));
    expect(venueStatus).toHaveBeenCalledTimes(11);
  });

  it.each<[string, ApiResult<VenueStatus>, true?]>([
    ['enabled: false', { ok: true, data: { enabled: false } }],
    ['404 not_mounted', authoredRefusal('not_mounted', { key: 'serviceRefusal' }, 404)],
    ['501 not_supported', authoredRefusal('not_supported', { key: 'serviceRefusal' }, 501)],
    ['edge.upstream_unwired', { ok: false, reason: 'unreachable', message: 'Not connected', code: 'edge.upstream_unwired', status: 503 }],
    ['401 unauthorized', authoredRefusal('unauthorized', { key: 'serviceRefusal' }, 401), true],
    ['invalid_response', authoredRefusal('invalid_response', { key: 'unverifiedRead' }, 200), true],
  ])(
    'settles immediately to off with no retry on permanent answer, and says when it could not be read: %s',
    async (_label, reply, unread) => {
      const settled = unread ? { mode: 'off', unread: true } : { mode: 'off' };
      venueStatus.mockResolvedValue(reply);

      act(() =>
        root.render(
          <TestSessionProvider value={session}>
            <Probe />
          </TestSessionProvider>,
        ),
      );
      await flush();

      expect(venueStatus).toHaveBeenCalledTimes(1);
      expect(latest).toEqual(settled);

      await act(async () => void vi.advanceTimersByTime(60_000));
      expect(venueStatus).toHaveBeenCalledTimes(1);
      expect(latest).toEqual(settled);
    },
  );

  it('keeps mode on across reload() while retrying a transient failure, then applies the fresh status', async () => {
    const down: VenueStatus = {
      enabled: true,
      available: false,
      refusal: { code: 'venue_down', detail: 'TEST venue is down' },
    };
    venueStatus
      .mockResolvedValueOnce({ ok: true, data: VENUE_UP })
      .mockResolvedValueOnce(authoredRefusal('unreachable', { key: 'serviceUnreachable' }))
      .mockResolvedValueOnce({ ok: true, data: down });

    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Probe />
        </TestSessionProvider>,
      ),
    );
    await flush();
    expect(latest).toMatchObject({ mode: 'on', status: VENUE_UP });

    act(() => {
      if (latest?.mode === 'on') latest.reload();
    });
    await flush();
    expect(venueStatus).toHaveBeenCalledTimes(2);
    expect(latest).toMatchObject({ mode: 'on', status: VENUE_UP, retrying: true });

    await act(async () => void vi.advanceTimersByTime(1_000));
    await flush();
    expect(venueStatus).toHaveBeenCalledTimes(3);
    expect(latest).toMatchObject({ mode: 'on', status: down });
    expect(latest).not.toHaveProperty('retrying');
  });

  it('keeps reload() on and reading every 15 s past the schedule, then applies the fresh status (#13000)', async () => {
    venueStatus
      .mockResolvedValueOnce({ ok: true, data: VENUE_UP })
      .mockResolvedValue(authoredRefusal('unreachable', { key: 'serviceUnreachable' }));

    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Probe />
        </TestSessionProvider>,
      ),
    );
    await flush();
    expect(latest).toMatchObject({ mode: 'on', status: VENUE_UP });

    act(() => {
      if (latest?.mode === 'on') latest.reload();
    });
    await flush();
    expect(latest).toMatchObject({ mode: 'on', status: VENUE_UP });

    for (const wait of [1_000, 2_000, 4_000, 8_000]) {
      await act(async () => void vi.advanceTimersByTime(wait));
      await flush();
      expect(latest).toMatchObject({ mode: 'on', status: VENUE_UP, retrying: true });
    }
    await act(async () => void vi.advanceTimersByTime(15_000));
    await flush();
    expect(venueStatus).toHaveBeenCalledTimes(7);
    expect(latest).toMatchObject({ mode: 'on', status: VENUE_UP, retrying: true });

    await act(async () => void vi.advanceTimersByTime(15_000));
    await flush();
    expect(venueStatus).toHaveBeenCalledTimes(8);
    expect(latest).toMatchObject({ mode: 'on', status: VENUE_UP, retrying: true });

    const down: VenueStatus = { enabled: true, available: false, refusal: { code: 'venue_down', detail: 'TEST venue is down' } };
    venueStatus.mockResolvedValue({ ok: true, data: down });
    await act(async () => void vi.advanceTimersByTime(15_000));
    await flush();
    expect(venueStatus).toHaveBeenCalledTimes(9);
    expect(latest).toMatchObject({ mode: 'on', status: down });
    expect(latest).not.toHaveProperty('retrying');
  });

  // Catches: a desk that says it is switched off, until a reload, because it was opened in too many tabs at once; a spent limit and a real refusal are both a plain failed answer.
  it('a spent request limit is asked again, never read as switched off', async () => {
    venueStatus
      .mockResolvedValueOnce(authoredRefusal('error', { key: 'serviceRefusal' }, 429))
      .mockResolvedValue({ ok: true, data: VENUE_UP });
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Probe />
        </TestSessionProvider>,
      ),
    );
    await flush();
    expect(latest).toEqual({ mode: 'checking', retrying: true });
    await act(async () => void vi.advanceTimersByTime(1_000));
    await flush();
    expect(latest).toMatchObject({ mode: 'on', status: VENUE_UP });
  });

  // Catches: a desk opened while the venue is down that says so for ever: the answer "not available" is a good answer in shape, so the desk took it as its last word and only a reload asked again.
  it('keeps asking a venue that says it is not available, and opens when it is', async () => {
    const shut: VenueStatus = { enabled: true, available: false, refusal: { code: 'venue_down', detail: 'TEST: the venue is down' } };
    venueStatus.mockResolvedValue({ ok: true, data: shut });
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Probe />
        </TestSessionProvider>,
      ),
    );
    await flush();
    expect(latest).toMatchObject({ mode: 'on', status: shut });
    for (let second = 0; second < 60; second += 1) {
      await act(async () => void vi.advanceTimersByTime(1_000));
      await flush();
    }
    venueStatus.mockResolvedValue({ ok: true, data: VENUE_UP });
    await act(async () => void vi.advanceTimersByTime(15_000));
    await flush();
    expect(latest).toMatchObject({ mode: 'on', status: VENUE_UP });
    const asked = venueStatus.mock.calls.length;
    await act(async () => void vi.advanceTimersByTime(60_000));
    expect(venueStatus).toHaveBeenCalledTimes(asked);
  });

  it('cancels a pending retry timer and aborts on unmount, sign-out, or skip', async () => {
    venueStatus.mockResolvedValue(authoredRefusal('unreachable', { key: 'serviceUnreachable' }));

    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Probe />
        </TestSessionProvider>,
      ),
    );
    await flush();
    expect(venueStatus).toHaveBeenCalledTimes(1);
    const firstSignal = venueStatus.mock.calls[0]![0];
    expect(firstSignal?.aborted).toBe(false);

    session.userId = null;
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Probe />
        </TestSessionProvider>,
      ),
    );
    expect(firstSignal?.aborted).toBe(true);
    expect(latest).toEqual({ mode: 'off' });
    await act(async () => void vi.advanceTimersByTime(60_000));
    expect(venueStatus).toHaveBeenCalledTimes(1);

    session.userId = 'u1';
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Probe skip={false} />
        </TestSessionProvider>,
      ),
    );
    await flush();
    expect(venueStatus).toHaveBeenCalledTimes(2);
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Probe skip={true} />
        </TestSessionProvider>,
      ),
    );
    expect(latest).toEqual({ mode: 'off' });
    await act(async () => void vi.advanceTimersByTime(60_000));
    expect(venueStatus).toHaveBeenCalledTimes(2);

    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Probe skip={false} />
        </TestSessionProvider>,
      ),
    );
    await flush();
    expect(venueStatus).toHaveBeenCalledTimes(3);
    act(() => root.unmount());
    await act(async () => void vi.advanceTimersByTime(60_000));
    expect(venueStatus).toHaveBeenCalledTimes(3);
    root = createRoot(host);
  });
});
