import { describe, expect, it, vi } from 'vitest';
import {
  deviceAddress,
  extractVerifyCode,
  isIosNonStandalone,
  pushDeviceGuidance,
  unsubscribeDevice,
  waitForVerifyCode,
  type PushHost,
} from './push-device';

const VAPID_KEY = Buffer.alloc(65, 7).toString('base64url');

function makeHost(overrides: Partial<PushHost> = {}): PushHost {
  return {
    Notification: { permission: 'granted', requestPermission: vi.fn(async () => 'granted') },
    PushManager: {},
    navigator: {
      userAgent: 'Mozilla/5.0 Chrome/134.0',
      serviceWorker: {
        register: vi.fn(async () => ({
          active: {},
          pushManager: {
            getSubscription: vi.fn(async () => null),
            subscribe: vi.fn(async () => ({
              toJSON: () => ({
                endpoint: 'https://fcm.googleapis.com/fcm/send/token-1',
                keys: { p256dh: 'p256dh-key-aaaaaaaaaaaaaaaa', auth: 'auth-key-aaaaaaaaaa' },
              }),
            })),
          },
        })),
      },
    },
    ...overrides,
  };
}

describe('push-device helpers', () => {
  it('gives one-sentence Brave guidance when Brave blocks Google push messaging', async () => {
    const abortErr = Object.assign(new Error('Registration failed - push service error'), { name: 'AbortError' });
    const host = makeHost({
      navigator: {
        userAgent: 'Mozilla/5.0 Chrome/134.0',
        brave: { isBrave: async () => true },
        serviceWorker: {
          register: vi.fn(async () => ({
            active: {},
            pushManager: {
              getSubscription: vi.fn(async () => null),
              subscribe: vi.fn(async () => {
                throw abortErr;
              }),
            },
          })),
        },
      },
    });
    const res = await deviceAddress(host, VAPID_KEY);
    expect(res).toEqual({
      ok: false,
      code: 'brave_push_off',
      words: pushDeviceGuidance('brave'),
    });
    expect(res.ok === false && res.words).toContain('Use Google services for push messaging');
    expect(res.ok === false && res.words).toContain('Relaunch');
    expect(res.ok === false && res.words).toContain('After a Brave restart, open INTAFACED once so alerts listen again.');
  });

  it('gives one-sentence iPhone Home Screen guidance in non-standalone Safari, and allows standalone Home Screen', async () => {
    const safari = makeHost({
      navigator: {
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
        standalone: false,
      },
    });
    expect(isIosNonStandalone(safari)).toBe(true);
    expect(await deviceAddress(safari, VAPID_KEY)).toEqual({
      ok: false,
      code: 'iphone_home_screen',
      words: pushDeviceGuidance('iphone'),
    });

    const installed = makeHost({
      matchMedia: () => ({ matches: true }),
      navigator: {
        ...makeHost().navigator,
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
        standalone: true,
      },
    });
    expect(isIosNonStandalone(installed)).toBe(false);
    const ok = await deviceAddress(installed, VAPID_KEY);
    expect(ok.ok).toBe(true);
  });

  it('replaces a subscription whose VAPID public key changed and unsubscribes cleanly', async () => {
    const unsub = vi.fn(async () => true);
    const subscribe = vi.fn(async () => ({
      toJSON: () => ({
        endpoint: 'https://fcm.googleapis.com/fcm/send/fresh-sub',
        keys: { p256dh: 'p256dh-fresh-aaaaaaaaaaaaaa', auth: 'auth-fresh-aaaaaaaa' },
      }),
    }));
    const oldSub = {
      options: { applicationServerKey: new Uint8Array(65).fill(1).buffer },
      toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/old-sub', keys: {} }),
      unsubscribe: unsub,
    };
    const host = makeHost({
      navigator: {
        userAgent: 'Chrome',
        serviceWorker: {
          register: vi.fn(async () => ({
            active: {},
            pushManager: { getSubscription: vi.fn(async () => oldSub), subscribe },
          })),
          getRegistration: vi.fn(async () => ({
            active: {},
            pushManager: { getSubscription: vi.fn(async () => oldSub), subscribe },
          })),
        },
      },
    });

    const res = await deviceAddress(host, VAPID_KEY);
    expect(res.ok).toBe(true);
    expect(unsub).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(1);
    expect(await unsubscribeDevice(host)).toBe(true);
    expect(unsub).toHaveBeenCalledTimes(2);
  });

  it('extracts and receives a 6-digit verification code from the service worker message channel', async () => {
    expect(extractVerifyCode('Confirmation code: 904217.')).toBe('904217');
    expect(extractVerifyCode('No code here')).toBeNull();

    const listeners = new Set<(event: { data?: unknown }) => void>();
    const host = makeHost({
      navigator: {
        serviceWorker: {
          register: vi.fn(),
          addEventListener: (_type, fn) => listeners.add(fn),
          removeEventListener: (_type, fn) => listeners.delete(fn),
        },
      },
    });
    const wait = waitForVerifyCode(host, 2_000);
    for (const fn of listeners) fn({ data: { type: 'intafaced:push-verify', body: 'Code 551829 expires soon.' } });
    expect(await wait.promise).toBe('551829');
    expect(listeners.size).toBe(0);
  });
});

describe('the file that subscribes this browser', () => {
  // Catches: a press on "Alerts on this device" that ends in nothing, or can never work again, after its file was lost once. No type knows that a file can be.
  it('says so when it can’t be loaded, and a second try works', async () => {
    vi.doMock('./push-subscribe', () => {
      throw new Error('no file');
    });
    expect(await deviceAddress(makeHost(), VAPID_KEY)).toMatchObject({ ok: false, words: expect.stringContaining('didn’t load') });
    vi.doUnmock('./push-subscribe');
    expect(await deviceAddress(makeHost(), VAPID_KEY)).toMatchObject({ ok: true });
  });
});
