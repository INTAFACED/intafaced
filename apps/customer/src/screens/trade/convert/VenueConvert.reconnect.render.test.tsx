// @vitest-environment happy-dom
/**
 * The Convert room on a venue that answered "unavailable" offers Retry (the venue mode's `reload()`). While that
 * reload's status read keeps failing, the room keeps its last status and says it is reconnecting, the shared words
 * every venue room uses, for as long as the read keeps failing (1, 2, 4, 8, 15 s, then every 15 s), until it answers.
 * The venue status replies are TEST stubs.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authoredRefusal, type ApiResult } from '../../../shared/api';
import type { VenueStatus } from '../../../features/trade/venue-api';

const venueStatus = vi.hoisted(() => vi.fn<(signal?: AbortSignal) => Promise<unknown>>());
const session = vi.hoisted(() => ({
  userId: 'u-test',
  api: {
    rest: (path: string, _schema: unknown, options: { signal?: AbortSignal } = {}) => {
      if (path === '/venue/status') return venueStatus(options.signal);
      throw new Error(`unexpected ${path}`);
    },
  },
}));
vi.mock('../../../features/session/session', () => ({ useSession: () => session }));

const { useVenueMode } = await import('../../../features/trade/use-venue-mode');
const { VenueConvertRoom } = await import('./VenueConvert');

const DOWN: VenueStatus = { enabled: true, available: false, refusal: { code: 'venue_down', detail: 'TEST venue is down' } };
const failing: ApiResult<VenueStatus> = authoredRefusal('unreachable', { key: 'gatewayUnreachable' }, 503);

function Room() {
  const mode = useVenueMode();
  if (mode.mode !== 'on') return <p data-testid="probe-mode">{mode.mode}</p>;
  return <VenueConvertRoom mode={mode} asked={{ from: null, to: null }} />;
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const flush = () => act(async () => void (await Promise.resolve()));
const UNAVAILABLE = 'The trading venue can’t be reached right now. Nothing was priced or sent.';
const WORDS = 'Reconnecting to the trading service. This opens when it answers.';
const reconnecting = () => host.querySelector('[data-venue-reconnecting]');

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  venueStatus.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('Convert room, Retry while the venue status read keeps failing', () => {
  it('says it is reconnecting beside the unavailable card through every retry, and keeps saying it while the reads every 15 s keep failing', async () => {
    venueStatus.mockResolvedValueOnce({ ok: true, data: DOWN }).mockResolvedValue(failing);
    act(() => root.render(<Room />));
    await flush();
    expect(host.querySelector('[data-testid="cvt-card"]')?.textContent).toContain(UNAVAILABLE);
    expect(reconnecting()).toBeNull();

    const retry = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Try again');
    expect(retry).toBeDefined();
    act(() => retry!.click());
    await flush();
    expect(venueStatus).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[data-testid="cvt-card"]')?.textContent).toContain(UNAVAILABLE);
    expect(reconnecting()?.textContent).toBe(WORDS);
    expect(reconnecting()?.getAttribute('role')).toBe('status');

    for (const wait of [1_000, 2_000, 4_000, 8_000]) {
      await act(async () => void vi.advanceTimersByTime(wait));
      await flush();
      expect(reconnecting()?.textContent).toBe(WORDS);
    }
    for (const calls of [7, 8, 9]) {
      await act(async () => void vi.advanceTimersByTime(15_000));
      await flush();
      expect(venueStatus).toHaveBeenCalledTimes(calls);
      expect(host.querySelector('[data-testid="cvt-card"]')?.textContent).toContain(UNAVAILABLE);
      expect(reconnecting()?.textContent).toBe(WORDS);
    }
    expect(host.querySelector('[data-testid="probe-mode"]')).toBeNull();
  });

  it('drops the reconnecting words when a retry answers', async () => {
    venueStatus
      .mockResolvedValueOnce({ ok: true, data: DOWN })
      .mockResolvedValueOnce(failing)
      .mockResolvedValueOnce({ ok: true, data: DOWN });
    act(() => root.render(<Room />));
    await flush();
    act(() => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Try again')!.click());
    await flush();
    expect(reconnecting()).not.toBeNull();
    await act(async () => void vi.advanceTimersByTime(1_000));
    await flush();
    expect(venueStatus).toHaveBeenCalledTimes(3);
    expect(reconnecting()).toBeNull();
    expect(host.querySelector('[data-testid="cvt-card"]')?.textContent).toContain(UNAVAILABLE);
  });
});
