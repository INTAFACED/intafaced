// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// TEST data only. Trusted devices in Security: the service stores a browser's raw user agent as each row's
// label; the row names it the way Your devices does ("Chrome on Linux"), and a label that is no browser string stays.
const USER = '12345678-1234-4234-8234-123456789abc';
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36';
const world = vi.hoisted(() => ({ list: null as unknown }));
const api = {
  call: (record: { path: string }) =>
    Promise.resolve(record.path === 'trustedDevices.list' ? world.list : { ok: false, reason: 'unavailable', code: 'x', message: 'x' }),
};
vi.mock('../session/session', () => ({ useSession: () => ({ userId: USER, api }) }));

import { TrustedDevices } from './TrustedDevices';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
async function settleUntil(done: () => boolean) {
  for (let turn = 0; turn < 50 && !done(); turn += 1) await act(async () => {});
}
const device = (id: string, label: string, current = false) => ({
  id,
  label,
  firstSeenAt: '2026-11-28T10:00:00.000Z',
  lastSeenAt: '2026-11-28T10:00:00.000Z',
  trustedUntil: null,
  current,
  newSignIn: false,
});

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

describe('trusted devices', () => {
  it('names each browser from its user agent, and keeps a label that is not one', async () => {
    world.list = {
      ok: true,
      data: {
        check: 'on',
        devices: [
          device('11111111-1111-4111-8111-111111111111', UA, true),
          device('22222222-2222-4222-8222-222222222222', 'Unknown browser'),
        ],
        waiting: [
          {
            flowId: '33333333-3333-4333-8333-333333333333',
            label: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
            createdAt: '2026-12-04T10:00:00.000Z',
            expiresAt: '2026-12-04T10:15:00.000Z',
          },
        ],
      },
    };
    root = createRoot(host);
    const mounted = root;
    await act(async () => mounted.render(<TrustedDevices />));
    await settleUntil(() => host.querySelectorAll('strong').length > 0);
    expect([...host.querySelectorAll('li strong')].map((el) => el.textContent)).toEqual(['Chrome on Linux', 'Unknown browser']);
    expect(host.textContent).not.toContain('Mozilla/5.0');
    const names = [...host.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));
    expect(names).toEqual(['Approve Safari on iOS', 'Remove Chrome on Linux', 'Remove Unknown browser']);
  });
});
