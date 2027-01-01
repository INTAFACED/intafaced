// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NOTIFY_KEEP_DEVICE,
  NOTIFY_PUSH_KEY,
  NOTIFY_REGISTER_TARGET,
  NOTIFY_REMOVE_TARGET,
  NOTIFY_TARGETS,
  NOTIFY_VERIFY_TARGET,
} from '@intafaced/contracts/notify-procedures';
import { NOTIFY_SET_CATEGORY_PREF, NOTIFY_SET_MUTE } from '@intafaced/contracts/notify-notify-procedures';
import type { ApiClient } from '../../../shared/api';
import { buildChannels } from '../../../features/notifications/screen/channels';
import { channelState } from '../../../features/notifications/screen/prefs';
import { clearPushOwner, readPushOwner, writePushOwner, type PushHost } from '../../../features/notifications/screen/push-device';
import { createAlerts } from '../alerts';
import { cell } from '../cell';
import { disconnectPushForSignOut, reconcilePushOwner, type Told } from './telling';
import { tellingOf } from './telling-words';
import { disableOtherDevices, disablePushDevice, enablePushDevice } from './telling-sends';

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

  it('arms the verification wait only after subscribe and registerTarget complete, and names rate-limit refusals clearly', async () => {
    vi.useFakeTimers();
    try {
      const listeners = new Set<(event: { data?: unknown }) => void>();
      const startMessages = vi.fn();
      let subscribeCalls = 0;
      let finishSubscribe!: () => void;
      let finishRegister!: () => void;
      const host: PushHost = {
        Notification: { permission: 'granted', requestPermission: vi.fn(async () => 'granted') },
        PushManager: {},
        navigator: {
          userAgent: 'Mozilla/5.0 Chrome/134.0',
          serviceWorker: {
            startMessages,
            register: vi.fn(async () => ({
              active: {},
              pushManager: {
                getSubscription: vi.fn(async () => null),
                subscribe: vi.fn(async () => {
                  subscribeCalls += 1;
                  await new Promise<void>((resolve) => {
                    finishSubscribe = resolve;
                  });
                  return { toJSON: () => JSON.parse(SUB_ADDRESS) };
                }),
              },
            })),
            addEventListener: (_type, fn) => listeners.add(fn),
            removeEventListener: (_type, fn) => listeners.delete(fn),
          },
        },
      };
      const api = fakeApi({
        [NOTIFY_PUSH_KEY.name]: () => ({ ok: true, data: { publicKey: VAPID_KEY, unsetCode: null } }),
        [NOTIFY_REGISTER_TARGET.name]: async () => {
          await new Promise<void>((resolve) => {
            finishRegister = resolve;
          });
          return {
            ok: true,
            data: { status: 'sent', channel: 'push', code: null, expiresAt: new Date(Date.now() + 60_000).toISOString() },
          };
        },
        [NOTIFY_VERIFY_TARGET.name]: (input) => ({
          ok: true,
          data: { verified: (input as { code: string }).code === '654321', code: null },
        }),
        [NOTIFY_SET_MUTE.name]: () => ({ ok: true, data: [{ channel: 'push', muted: false }] }),
      });

      const pending = enablePushDevice(api, 'user-slow', host, { verifyWaitMs: 1_000 });
      // Advance 5,000ms (> verifyWaitMs) during subscribe and another 5,000ms during registerTarget: wait timer must NOT expire yet!
      await vi.advanceTimersByTimeAsync(5_000);
      finishSubscribe();
      await vi.advanceTimersByTimeAsync(5_000);
      finishRegister();
      await vi.advanceTimersByTimeAsync(500);
      for (const fn of listeners) fn({ data: { type: 'intafaced:push-verify', body: 'Your code is 654321.' } });

      const result = await pending;
      expect(result).toEqual({ kind: 'answer', answer: { result: 'done', words: 'Alerts are on for this device.' } });
      expect(subscribeCalls).toBe(1);
      expect(startMessages).toHaveBeenCalledTimes(1);

      const limitedApi = fakeApi({
        [NOTIFY_PUSH_KEY.name]: () => ({ ok: true, data: { publicKey: VAPID_KEY, unsetCode: null } }),
        [NOTIFY_REGISTER_TARGET.name]: () => ({
          ok: true,
          data: { status: 'refused', channel: 'push', code: 'channel.register_rate_limited', expiresAt: new Date().toISOString() },
        }),
      });
      const limitedPending = enablePushDevice(limitedApi, 'user-limited', host, { verifyWaitMs: 1_000 });
      await vi.advanceTimersByTimeAsync(0);
      finishSubscribe();
      const limited = await limitedPending;
      expect(limited).toEqual({
        kind: 'answer',
        answer: {
          result: 'refused',
          code: 'next.channel.register_rate_limited',
          words: 'Too many tries. Wait a few minutes, then try again.',
        },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks a new address again while its push service does not know it yet, and stops once this browser gave it up', async () => {
    vi.useFakeTimers();
    try {
      const listeners = new Set<(event: { data?: unknown }) => void>();
      const host: PushHost = {
        Notification: { permission: 'granted', requestPermission: vi.fn(async () => 'granted') },
        PushManager: {},
        navigator: {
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
      const asked: unknown[] = [];
      let readyAt = Date.now() + 15_000;
      const api = fakeApi({
        [NOTIFY_PUSH_KEY.name]: () => ({ ok: true, data: { publicKey: VAPID_KEY, unsetCode: null } }),
        [NOTIFY_REGISTER_TARGET.name]: (input) => {
          asked.push(input);
          const expiresAt = new Date(Date.now() + 60_000).toISOString();
          if (Date.now() < readyAt)
            return { ok: true, data: { status: 'refused', channel: 'push', code: 'channel.address_not_ready', expiresAt } };
          queueMicrotask(() => {
            for (const fn of listeners) fn({ data: { type: 'intafaced:push-verify', body: 'Your code is 314159.' } });
          });
          return { ok: true, data: { status: 'sent', channel: 'push', code: null, expiresAt } };
        },
        [NOTIFY_REMOVE_TARGET.name]: () => ({ ok: true, data: { removed: true } }),
        [NOTIFY_VERIFY_TARGET.name]: () => ({ ok: true, data: { verified: true, code: null } }),
        [NOTIFY_SET_MUTE.name]: () => ({ ok: true, data: [{ channel: 'push', muted: false }] }),
      });

      const young = enablePushDevice(api, 'user-young', host);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await young).toEqual({ kind: 'answer', answer: { result: 'done', words: 'Alerts are on for this device.' } });
      expect(new Set(asked.map((input) => JSON.stringify(input))).size).toBe(1);

      // An address that stays gone ends with the plain sentence, not with an endless wait.
      readyAt = Infinity;
      const gone = enablePushDevice(api, 'user-gone', host);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await gone).toMatchObject({ answer: { result: 'refused', words: 'Could not reach this device yet. Try again.' } });

      // Switched off or signed out during the wait: the address is not registered once more.
      asked.length = 0;
      const left = enablePushDevice(api, 'user-left', host);
      await vi.advanceTimersByTimeAsync(1_000);
      await disconnectPushForSignOut(api, host);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(await left).toMatchObject({ answer: { result: 'refused' } });
      expect(asked).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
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
    const removed: unknown[] = [];
    const api = fakeApi({
      [NOTIFY_TARGETS.name]: () => ({
        ok: true,
        data: [
          {
            channel: 'push',
            address: SUB_ADDRESS,
            locale: 'en',
            verifiedAt: null,
            devices: ['https://web.push.apple.com/phone-1', ENDPOINT],
          },
        ],
      }),
      [NOTIFY_REMOVE_TARGET.name]: (input) => {
        removed.push(input);
        return { ok: true, data: { removed: true } };
      },
    });

    // User A signs out -> server target removed + browser subscription unsubscribed + owner cleared.
    writePushOwner('user-a');
    await disconnectPushForSignOut(api, host);
    // Only this browser: their phone goes on hearing.
    expect(removed).toEqual([{ channel: 'push', device: ENDPOINT }]);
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

    // Catches: the laptop going silent because the phone was asked later, and a stranger's leftover kept because somebody has two devices.
    const PHONE = 'https://web.push.apple.com/phone-1';
    const phone = { state: 'on', to: JSON.stringify({ endpoint: PHONE }) } as const;
    await reconcilePushOwner('user-b', { ...phone, devices: [PHONE, ENDPOINT] }, host);
    expect(unsub).toHaveBeenCalledTimes(3);
    expect(readPushOwner()).toBe('user-b');
    // It says once which sign-in it is in, and again only if nobody heard it.
    const told: unknown[] = [];
    let reached = false;
    const hearing = fakeApi({
      [NOTIFY_KEEP_DEVICE.name]: (input) => {
        told.push(input);
        return reached ? { ok: true, data: { kept: true } } : { ok: false, code: 'unavailable', message: '' };
      },
    });
    const open = () => reconcilePushOwner('user-b', { ...phone, devices: [PHONE, ENDPOINT] }, host, hearing);
    await open();
    reached = true;
    await open();
    await open();
    expect(told).toEqual([{ device: ENDPOINT }, { device: ENDPOINT }]);
    removed.length = 0;
    await disableOtherDevices(api, host);
    expect(removed).toEqual([{ channel: 'push', device: PHONE }]);

    // Explicit disable cleans both server and device.
    const off = await disablePushDevice(api, host);
    expect(off).toEqual({ result: 'done', words: 'Alerts are off for this device.' });
    expect(unsub).toHaveBeenCalledTimes(4);
    expect(removed[1]).toEqual({ channel: 'push', device: ENDPOINT });
    expect(readPushOwner()).toBeNull();

    hasSub = true;
    await reconcilePushOwner('user-b', { ...phone, devices: [PHONE] }, host);
    expect(unsub).toHaveBeenCalledTimes(5);

    // Catches: a device of theirs the service doesn't name yet, thrown out of its own browser, and a stranger's leftover kept because nobody answered.
    await reconcilePushOwner(null, null, host);
    const asks = (answer: unknown) => {
      hasSub = true;
      unsub.mockClear();
      return reconcilePushOwner('user-b', { ...phone, devices: [PHONE] }, host, fakeApi({ [NOTIFY_KEEP_DEVICE.name]: () => answer }));
    };
    expect(await asks({ ok: false, code: 'unavailable', message: '' })).toBe(false);
    expect(unsub).not.toHaveBeenCalled();
    expect(await asks({ ok: true, data: { kept: true } })).toBe(true);
    expect(unsub).not.toHaveBeenCalled();
    expect(readPushOwner()).toBe('user-b');
    await reconcilePushOwner(null, null, host);
    expect(await asks({ ok: true, data: { kept: false } })).toBe(false);
    expect(unsub).toHaveBeenCalledTimes(1);
  });

  it('says for each device whether it hears, and how many others do', () => {
    const at = (endpoint: string) => JSON.stringify({ endpoint });
    const way = (row: object, own: string | null) => {
      const channels = buildChannels([{ channel: 'push', configured: true, available: true }], [], [row as never]);
      const telegram = { state: 'off', handle: null, test: false } as never;
      const push = tellingOf({ channels, rows: [], telegram }, own).ways.find((one) => one.way === 'push')!;
      return [push.state, push.here, push.others];
    };
    const row = { channel: 'push', address: at('b'), locale: 'en', verifiedAt: null };
    // B was asked and hasn't said yes, and A hears. Nobody is told that nothing reaches them, and B is still asked.
    expect(way({ ...row, devices: ['a'] }, 'a')).toEqual(['on', true, 0]);
    expect(way({ ...row, devices: ['a'] }, 'b')).toEqual(['on', false, 1]);
    expect(way({ ...row, verifiedAt: 'now', devices: ['b', 'a'] }, 'a')).toEqual(['on', true, 1]);
    expect(way({ ...row, devices: [] }, 'b')).toEqual(['asked', true, 0]);
    // A service that names no devices yet: the address is the only one.
    expect(way({ ...row, verifiedAt: 'now' }, 'b')).toEqual(['on', true, 0]);
  });

  it('unlocks device push setup only when svc-notify reports push configured and available, and offers it for fills and alerts alone', async () => {
    const rows: Told['rows'] = (['security', 'orders', 'price_alerts', 'promotions'] as const).flatMap((category) =>
      (['in_app', 'email', 'push', 'sms'] as const).map((channel) => ({
        category,
        channel,
        enabled: true,
        locked: category === 'security',
        configured: channel === 'in_app' || channel === 'push',
        notConnected: null,
      })),
    );
    const telegram: Told['telegram'] = { state: 'off', reason: 'notify.telegram_token_unset' };

    // Unprobed gateway (configured: true, available: false) -> channelState is platformOff and UI push state is 'off'.
    const unprobed = buildChannels(
      [
        { channel: 'email', configured: false, available: false },
        { channel: 'push', configured: true, available: false },
        { channel: 'sms', configured: false, available: false },
      ],
      [{ channel: 'push', muted: false }],
      [],
    );
    expect(channelState('push', unprobed.push.facts)).toBe('platformOff');
    expect(tellingOf({ channels: unprobed, rows, telegram }, null).ways.find((w) => w.way === 'push')?.state).toBe('off');

    // Probed gateway (configured: true, available: true) -> noTarget ('not set up') so the device switch is visible.
    const probed = buildChannels(
      [
        { channel: 'email', configured: false, available: false },
        { channel: 'push', configured: true, available: true },
        { channel: 'sms', configured: false, available: false },
      ],
      [{ channel: 'push', muted: false }],
      [],
    );
    expect(channelState('push', probed.push.facts)).toBe('noTarget');
    expect(tellingOf({ channels: probed, rows, telegram }, null).ways.find((w) => w.way === 'push')?.state).toBe('not set up');

    // Once verified on this browser -> channelState is 'on', push.here is true, and only fills and alerts list 'push'.
    const verified = buildChannels(
      [
        { channel: 'email', configured: false, available: false },
        { channel: 'push', configured: true, available: true },
        { channel: 'sms', configured: false, available: false },
      ],
      [{ channel: 'push', muted: false }],
      [{ channel: 'push', address: SUB_ADDRESS, locale: 'en', verifiedAt: '2026-12-26T00:00:00.000Z' }],
    );
    expect(channelState('push', verified.push.facts)).toBe('on');
    const told = tellingOf({ channels: verified, rows, telegram }, ENDPOINT);
    expect(told.ways.find((w) => w.way === 'push')).toMatchObject({ state: 'on', here: true });
    for (const item of told.about) {
      expect(item.can.includes('push')).toBe(item.id === 'orders' || item.id === 'price_alerts');
    }

    // An alert says it reaches the device, and its switch is the one of price alerts there.
    const chosen: unknown[] = [];
    const storeOf = <T>(value: T) => ({ read: () => value, watch: () => () => {} });
    const loading = storeOf({ missing: 'loading' as const });
    const alerts = createAlerts({
      api: () =>
        fakeApi({
          [NOTIFY_SET_CATEGORY_PREF.name]: (input) => {
            chosen.push(input);
            return { ok: true, data: { rows: rows.map((row) => ({ ...row, enabled: false })), locked: false } };
          },
        }),
      userId: storeOf<string | null>('user-a'),
      kept: loading,
      rang: loading,
      quota: loading,
      ways: storeOf({
        value: [
          { channel: 'email' as const, facts: verified.email.facts, wanted: true },
          { channel: 'push' as const, facts: verified.push.facts, wanted: true },
          { channel: 'sms' as const, facts: verified.sms.facts, wanted: false },
        ],
        at: 1,
      }),
      again: () => {},
      markets: cell({ is: 'known' as const, value: [], at: 1 }),
      quote: () => cell({ is: 'loading' as const }),
      permission: () => 'granted',
    });
    const alertWays = alerts.ways.read();
    expect('value' in alertWays ? alertWays.value.map((w) => w.id) : []).toEqual(['here', 'email', 'push']);
    expect(await alerts.turn('push', false)).toEqual({ done: true });
    expect(chosen).toMatchObject([{ category: 'price_alerts', channel: 'push', enabled: false }]);
  });

  it('gives the iPhone Home Screen step only on non-standalone iOS, stays clean on Android Chrome and iOS Home Screen, and adds the Brave restart note only on Brave', () => {
    const probed = buildChannels(
      [
        { channel: 'email', configured: false, available: false },
        { channel: 'push', configured: true, available: true },
        { channel: 'sms', configured: false, available: false },
      ],
      [{ channel: 'push', muted: false }],
      [],
    );
    const telegram: Told['telegram'] = { state: 'off', reason: 'notify.out_of_app_off' };
    const rows: Told['rows'] = [];

    const iphoneSafari: PushHost = {
      navigator: {
        userAgent:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
        standalone: false,
      },
    };
    const iosSafariWay = tellingOf({ channels: probed, rows, telegram }, null, iphoneSafari, false).ways.find((w) => w.way === 'push');
    expect(iosSafariWay?.step).toContain('Add to Home Screen');
    expect(iosSafariWay?.note).toBeUndefined();

    const iphoneHomeScreen: PushHost = {
      Notification: { permission: 'default', requestPermission: vi.fn(async () => 'granted') },
      PushManager: {},
      matchMedia: () => ({ matches: true }),
      navigator: {
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
        standalone: true,
        serviceWorker: { register: vi.fn() },
      },
    };
    const iosStandaloneWay = tellingOf({ channels: probed, rows, telegram }, null, iphoneHomeScreen, false).ways.find(
      (w) => w.way === 'push',
    );
    expect(iosStandaloneWay?.step).toBeUndefined();
    expect(iosStandaloneWay?.note).toBeUndefined();

    const androidChrome: PushHost = {
      Notification: { permission: 'default', requestPermission: vi.fn(async () => 'granted') },
      PushManager: {},
      navigator: {
        userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Mobile Safari/537.36',
        serviceWorker: { register: vi.fn() },
      },
    };
    const androidWay = tellingOf({ channels: probed, rows, telegram }, null, androidChrome, false).ways.find((w) => w.way === 'push');
    expect(androidWay?.step).toBeUndefined();
    expect(androidWay?.note).toBeUndefined();

    const braveWay = tellingOf({ channels: probed, rows, telegram }, null, androidChrome, true).ways.find((w) => w.way === 'push');
    expect(braveWay?.step).toBeUndefined();
    expect(braveWay?.note).toBe('After a Brave restart, open INTAFACED once so alerts listen again.');
  });
});
