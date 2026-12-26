// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NOTIFY_PUSH_KEY,
  NOTIFY_REGISTER_TARGET,
  NOTIFY_REMOVE_TARGET,
  NOTIFY_VERIFY_TARGET,
} from '@intafaced/contracts/notify-procedures';
import { NOTIFY_SET_MUTE } from '@intafaced/contracts/notify-notify-procedures';
import type { ApiClient } from '../../../shared/api';
import { clearPushOwner, readPushOwner, writePushOwner, type PushHost } from '../../../features/notifications/screen/push-device';
import { disablePushDevice, disconnectPushForSignOut, enablePushDevice, reconcilePushOwner } from './telling';

const VAPID_KEY = Buffer.alloc(65, 9).toString('base64url');
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/device-abc';
const SUB_ADDRESS = JSON.stringify({
  endpoint: ENDPOINT,
  keys: { p256dh: 'p256dh-aaaaaaaaaaaaaaaaaaaa', auth: 'auth-aaaaaaaaaaaaaa' },
});

function fakeApi(handlers: Record<string, (input: unknown) => unknown>): ApiClient {
  const call = vi.fn(async (proc: { name: string }, input: unknown) => {
    const fn = handlers[proc.name];
    if (!fn) return { ok: false, code: 'unexpected', message: proc.name };
    return fn(input);
  });
  return {
    canWrite: () => true,
    call: call as ApiClient['call'],
    rest: vi.fn(),
    prime: vi.fn(),
    scopedRest: vi.fn(),
    plain: vi.fn(),
  };
}

describe('device push setup and cross-user isolation', () => {
  beforeEach(() => {
    localStorage.clear();
    clearPushOwner();
  });

  it('auto-verifies a push subscription end-to-end when push-sw forwards the verification code', async () => {
    const listeners = new Set<(event: { data?: unknown }) => void>();
    const host: PushHost = {
      Notification: { permission: 'default', requestPermission: vi.fn(async () => 'granted') },
      PushManager: {},
      navigator: {
        userAgent: 'Mozilla/5.0 Chrome/134.0',
        serviceWorker: {
          register: vi.fn(async () => ({
            active: {},
            pushManager: {
              getSubscription: vi.fn(async () => null),
              subscribe: vi.fn(async () => ({ toJSON: () => JSON.parse(SUB_ADDRESS) })),
            },
          })),
          addEventListener: (_type, fn) => listeners.add(fn),
          removeEventListener: (_type, fn) => listeners.delete(fn),
        },
      },
    };
    const verifiedCodes: string[] = [];
    const mutedCalls: unknown[] = [];
    const api = fakeApi({
      [NOTIFY_PUSH_KEY.name]: () => ({ ok: true, data: { publicKey: VAPID_KEY, unsetCode: null } }),
      [NOTIFY_REGISTER_TARGET.name]: () => {
        queueMicrotask(() => {
          for (const fn of listeners) fn({ data: { type: 'intafaced:push-verify', body: 'Your code is 314159.' } });
        });
        return { ok: true, data: { status: 'sent', channel: 'push', code: null, expiresAt: new Date(Date.now() + 60_000).toISOString() } };
      },
      [NOTIFY_VERIFY_TARGET.name]: (input) => {
        verifiedCodes.push((input as { code: string }).code);
        return { ok: true, data: { verified: true, code: null } };
      },
      [NOTIFY_SET_MUTE.name]: (input) => {
        mutedCalls.push(input);
        return { ok: true, data: [{ channel: 'push', muted: false }] };
      },
    });

    const result = await enablePushDevice(api, 'user-a', host, { verifyWaitMs: 2_000 });
    expect(result).toEqual({ kind: 'answer', answer: { result: 'done', words: 'Alerts are on for this device.' } });
    expect(verifiedCodes).toEqual(['314159']);
    expect(mutedCalls).toEqual([{ channel: 'push', muted: false }]);
    expect(readPushOwner()).toBe('user-a');
  });

  it('removes server target and browser subscription on sign-out and on switching to another user', async () => {
    const unsub = vi.fn(async () => true);
    let hasSub = true;
    const host: PushHost = {
      Notification: { permission: 'granted', requestPermission: vi.fn(async () => 'granted') },
      PushManager: {},
      navigator: {
        serviceWorker: {
          register: vi.fn(),
          getRegistration: vi.fn(async () => ({
            active: {},
            pushManager: {
              getSubscription: vi.fn(async () =>
                hasSub
                  ? {
                      endpoint: ENDPOINT,
                      toJSON: () => JSON.parse(SUB_ADDRESS),
                      unsubscribe: async () => {
                        hasSub = false;
                        return unsub();
                      },
                    }
                  : null,
              ),
              subscribe: vi.fn(),
            },
          })),
        },
      },
    };
    const removed: string[] = [];
    const api = fakeApi({
      [NOTIFY_REMOVE_TARGET.name]: (input) => {
        removed.push((input as { channel: string }).channel);
        return { ok: true, data: { removed: true } };
      },
    });

    // User A signs out -> server target removed + browser subscription unsubscribed + owner cleared.
    writePushOwner('user-a');
    await disconnectPushForSignOut(api, 'user-a', host);
    expect(removed).toEqual(['push']);
    expect(unsub).toHaveBeenCalledTimes(1);
    expect(readPushOwner()).toBeNull();

    // User B signs in while a stale subscription from User A remained -> immediately unsubscribed!
    hasSub = true;
    writePushOwner('user-a');
    await reconcilePushOwner('user-b', { state: 'not set up', to: null }, host);
    expect(unsub).toHaveBeenCalledTimes(2);
    expect(readPushOwner()).toBeNull();

    // Even if localStorage was wiped, a stale subscription whose endpoint doesn't match User B's target is unsubscribed.
    hasSub = true;
    await reconcilePushOwner('user-b', { state: 'not set up', to: null }, host);
    expect(unsub).toHaveBeenCalledTimes(3);

    // Temporary platform 'off' or muted state with matching endpoint keeps the valid browser subscription intact!
    hasSub = true;
    writePushOwner('user-b');
    await reconcilePushOwner('user-b', { state: 'off', to: SUB_ADDRESS }, host);
    await reconcilePushOwner('user-b', { state: 'not set up', to: SUB_ADDRESS }, host);
    expect(unsub).toHaveBeenCalledTimes(3);
    expect(readPushOwner()).toBe('user-b');

    // Explicit disable cleans both server and device.
    const off = await disablePushDevice(api, host);
    expect(off).toEqual({ result: 'done', words: 'Alerts are off for this device.' });
    expect(unsub).toHaveBeenCalledTimes(4);
    expect(readPushOwner()).toBeNull();
  });
});
