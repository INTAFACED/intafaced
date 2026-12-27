/**
 * What we tell this person, and how it reaches them. Our notices service keeps both, the same for today's pages. It also says which ways out of the app
 * it can really send by: one it can't is said here as it is, and nobody is asked for an address that nothing would come to.
 */
import type { NotifyTelegramStatus } from '@intafaced/contracts/notify-telegram-procedures';
import type { AlertWay } from '../../../features/notifications/screen/alert-ways';
import { buildChannels, type ChannelView } from '../../../features/notifications/screen/channels';
import {
  categoryPrefs,
  channelStatus,
  mutePrefs,
  pushKey,
  registerTarget,
  removeTarget,
  setCategoryPref,
  setMute,
  targets,
  verifyTarget,
  type CategoryId,
  type CategoryPrefRow,
} from '../../../features/notifications/screen/notify-api';
import { channelState, OUT_OF_APP, type ChannelState, type OutOfApp } from '../../../features/notifications/screen/prefs';
import {
  askPermission,
  BRAVE_RESTART_NOTE,
  browserHost,
  clearPushOwner,
  currentDeviceEndpoint,
  deviceAddress,
  isBraveBrowser,
  isIosNonStandalone,
  pushDeviceGuidance,
  readPermission,
  readPushOwner,
  unsubscribeDevice,
  waitForVerifyCode,
  writePushOwner,
  type PushHost,
} from '../../../features/notifications/screen/push-device';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Answer, Telling, Way } from '../../plug/person';
import { cell } from '../cell';
import { done, failed, refused } from './parts';

/** Endpoint of the active browser PushSubscription on this device (null when none or not yet read). */
export const localPushEndpoint = cell<string | null>({ is: 'known', value: null, at: 0 });
/** True once this browser is confirmed to be Brave (so screens can show Brave's restart caveat only in Brave). */
export const localPushBrave = cell<boolean>({ is: 'known', value: false, at: 0 });

export const readLocalPushEndpoint = (): string | null => {
  const now = localPushEndpoint.read();
  return 'value' in now ? now.value : null;
};

export const readLocalPushBrave = (): boolean => {
  const now = localPushBrave.read();
  return 'value' in now ? now.value : false;
};

const setLocalPushEndpoint = (endpoint: string | null): void => {
  if (readLocalPushEndpoint() !== endpoint) {
    localPushEndpoint.set({ is: 'known', value: endpoint, at: Date.now() });
  }
};

const setLocalPushBrave = (brave: boolean): void => {
  if (readLocalPushBrave() !== brave) {
    localPushBrave.set({ is: 'known', value: brave, at: Date.now() });
  }
};

export async function refreshLocalPushEndpoint(host: PushHost = browserHost()): Promise<string | null> {
  const [endpoint, brave] = await Promise.all([currentDeviceEndpoint(host), isBraveBrowser(host)]);
  setLocalPushBrave(brave);
  setLocalPushEndpoint(endpoint);
  return endpoint;
}

/**
 * Plain one-step instruction when this browser cannot enable Web Push directly (such as iPhone Safari before
 * Add to Home Screen, or blocked notifications). Returns `null` when alerts can be turned on directly (Android Chrome,
 * iPhone opened from Home Screen, desktop Chrome/Edge/Firefox/Brave).
 */
export function pushDeviceStep(host?: PushHost): string | null {
  if (!host && typeof window === 'undefined') return null;
  const target = host ?? browserHost();
  if (isIosNonStandalone(target)) return pushDeviceGuidance('iphone');
  const perm = readPermission(target);
  if (perm === 'denied') return pushDeviceGuidance('denied');
  if (perm === 'unsupported') return pushDeviceGuidance('unsupported');
  return null;
}

export interface NotifyChannels {
  readonly channels: Record<OutOfApp, Pick<ChannelView, 'facts' | 'address'>>;
  readonly rows: readonly CategoryPrefRow[];
}
export interface Told extends NotifyChannels {
  readonly telegram: NotifyTelegramStatus;
}
/** Shared between alerts and notification preferences so the 4 `svc-notify` calls run once instead of twice. */
export async function readNotifyChannels(api: ApiClient, signal: AbortSignal): Promise<ApiResult<NotifyChannels>> {
  const [status, mutes, addresses, rows] = await Promise.all([
    channelStatus(api, signal),
    mutePrefs(api, signal),
    targets(api, signal),
    categoryPrefs(api, signal),
  ]);
  if (!status.ok) return status;
  if (!mutes.ok) return mutes;
  if (!addresses.ok) return addresses;
  if (!rows.ok) return rows;
  return {
    ok: true,
    data: { channels: buildChannels(status.data, mutes.data, addresses.data), rows: rows.data },
  };
}
export function alertWaysOf({ channels, rows }: NotifyChannels): AlertWay[] {
  const wanted = (channel: OutOfApp) => rows.some((row) => row.category === 'price_alerts' && row.channel === channel && row.enabled);
  return OUT_OF_APP.map((channel) => ({ channel, facts: channels[channel].facts, wanted: wanted(channel) }));
}

/** What each part holds, so that nobody switches off more than they think. A stop that filled and a margin that runs low come with the orders. */
const ABOUT: Readonly<Record<CategoryId, string>> = {
  security: 'Sign-ins, protection and devices',
  orders: 'Orders, stops and low margin',
  price_alerts: 'Prices you set an alert for',
  promotions: 'Offers and rewards',
  news: 'What is new in the app',
  status: 'Repairs and outages',
};
const STATE: Readonly<Record<Exclude<ChannelState, 'always'>, readonly [Telling['ways'][number]['state'], string]>> = {
  platformOff: ['off', 'We can’t send this way.'],
  noTarget: ['not set up', 'No address yet.'],
  unverified: ['asked', 'Waits for the code we sent there.'],
  muted: ['not set up', 'You turned it off.'],
  on: ['on', 'Reaches you.'],
};
const WAYS = ['email', 'push', 'sms'] as const;
const cellOf = (way: Way): CategoryPrefRow['channel'] | null => (way === 'app' ? 'in_app' : way === 'telegram' ? null : way);

export function tellingOf(
  t: Told,
  thisDeviceEndpoint: string | null = readLocalPushEndpoint(),
  host?: PushHost,
  brave: boolean = readLocalPushBrave(),
): Telling {
  const ways: Telling['ways'] = [
    { way: 'app', state: 'on', to: null, words: 'Always, in What happened.' },
    ...WAYS.map((way) => {
      const { facts, address } = t.channels[way],
        [state, words] = STATE[channelState(way, facts) as Exclude<ChannelState, 'always'>];
      if (way === 'push') {
        const here = Boolean(thisDeviceEndpoint && endpointFromAddress(address) === thisDeviceEndpoint);
        const step = state !== 'off' && !here ? pushDeviceStep(host) : null;
        const note = state !== 'off' && brave ? BRAVE_RESTART_NOTE : null;
        return { way, state, to: address, words, here, ...(step ? { step } : {}), ...(note ? { note } : {}) };
      }
      return { way, state, to: address, words };
    }),
    t.telegram.state === 'off' || t.telegram.test
      ? { way: 'telegram', state: 'off', to: null, words: 'We can’t send this way.' }
      : t.telegram.state === 'linked'
        ? { way: 'telegram', state: 'on', to: t.telegram.handle, words: 'Fills, margin use and your profit target.' }
        : { way: 'telegram', state: 'not set up', to: null, words: 'Not linked yet.' },
  ];
  const reach = new Set(ways.filter((w) => w.state === 'on').map((w) => w.way));
  return {
    ways,
    about: (Object.keys(ABOUT) as CategoryId[]).flatMap((id) => {
      const mine = t.rows.filter((r) => r.category === id);
      if (!mine.length) return [];
      // Push carries only urgent closed-app trade warnings (controlled by "Alerts on this device"), never per-category notices.
      const can = (['app', 'email', 'sms'] as const).filter(
        (way) => reach.has(way) && mine.some((r) => r.channel === cellOf(way) && r.configured),
      );
      return [
        {
          id,
          words: ABOUT[id],
          can,
          on: can.filter((way) => mine.some((r) => r.channel === cellOf(way) && r.enabled)),
          always: mine.every((r) => r.locked),
        },
      ];
    }),
  };
}

/** One switch. The service answers with how all of them stand now, so nobody is told "saved" for a choice it didn't take. */
export async function tellAbout(api: ApiClient, now: Told | null, id: string, way: Way, on: boolean): Promise<Answer> {
  const channel = cellOf(way),
    row = now?.rows.find((r) => r.category === id && r.channel === channel);
  if (!row || !channel) return refused('no_such_notice', 'This can’t be chosen here.');
  if (row.locked) return refused('always_told', 'We always tell you about your account. That can’t be turned off.');
  const answer = await setCategoryPref(api, { category: row.category, channel, enabled: on });
  if (!answer.ok) return failed(answer);
  if (!answer.data.rows.some((r) => r.category === id && r.channel === channel && r.enabled === on))
    return refused('not_taken', 'The service didn’t take that. It is as it was.');
  return done(on ? 'You are told again from now on.' : 'You aren’t told about it any more.');
}

function endpointFromAddress(address: string | null | undefined): string | null {
  if (!address) return null;
  try {
    const parsed = JSON.parse(address) as { endpoint?: unknown };
    return typeof parsed.endpoint === 'string' && parsed.endpoint.length > 0 ? parsed.endpoint : null;
  } catch {
    return null;
  }
}

let enablingForUser: string | null = null;

/** A push service can answer "gone" for the first seconds of a good new address, so the same address is asked again for this long. */
const YOUNG_ADDRESS_MS = 24_000;
const ASK_AGAIN_MS = 3_000;

/** Stops when this browser gave the address up meanwhile (signed out, switched off, somebody else signed in). */
async function registerDevice(api: ApiClient, sub: { readonly address: string; readonly endpoint: string }) {
  const until = Date.now() + YOUNG_ADDRESS_MS;
  for (;;) {
    const reg = await registerTarget(api, { channel: 'push', address: sub.address });
    if (!reg.ok || reg.data.code !== 'channel.address_not_ready' || Date.now() >= until) return reg;
    await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
    if (readLocalPushEndpoint() !== sub.endpoint) return reg;
  }
}

export type EnablePushResult =
  { readonly kind: 'answer'; readonly answer: Answer } | { readonly kind: 'needs_code'; readonly words: string };

/** Subscribes this browser for Web Push, sends the real verification push, and auto-confirms when `push-sw.js` hears it. */
export async function enablePushDevice(
  api: ApiClient,
  userId: string,
  host: PushHost = browserHost(),
  { verifyWaitMs = 15_000 }: { verifyWaitMs?: number } = {},
): Promise<EnablePushResult> {
  if (isIosNonStandalone(host)) {
    return { kind: 'answer', answer: refused('iphone_home_screen', pushDeviceGuidance('iphone')) };
  }
  const initialPerm = readPermission(host);
  if (initialPerm === 'unsupported') {
    return { kind: 'answer', answer: refused('push_unsupported', pushDeviceGuidance('unsupported')) };
  }
  if (initialPerm === 'denied') {
    return { kind: 'answer', answer: refused('push_denied', pushDeviceGuidance('denied')) };
  }
  const keyRes = await pushKey(api);
  if (!keyRes.ok) return { kind: 'answer', answer: failed(keyRes) };
  if (!keyRes.data.publicKey) {
    return { kind: 'answer', answer: refused('push_unavailable', 'Device alerts aren’t available on this server yet.') };
  }
  const perm = await askPermission(host);
  if (perm !== 'granted') {
    return { kind: 'answer', answer: refused('push_denied', pushDeviceGuidance('denied')) };
  }

  enablingForUser = userId;
  // Subscribe first so slow cold-profile GCM/SW registration never eats into the verification wait window.
  let waiting: ReturnType<typeof waitForVerifyCode> | null = null;
  try {
    const sub = await deviceAddress(host, keyRes.data.publicKey);
    if (!sub.ok) {
      return { kind: 'answer', answer: refused(sub.code, sub.words) };
    }
    writePushOwner(userId);
    setLocalPushEndpoint(sub.endpoint);
    // Start listening before registerTarget so a fast verification push cannot race ahead of the listener,
    // and arm the timeout only once the server confirms the verification push was sent.
    waiting = waitForVerifyCode(host, verifyWaitMs, { autoStart: false });
    const reg = await registerDevice(api, sub);
    if (!reg.ok) {
      waiting.cancel();
      return { kind: 'answer', answer: failed(reg) };
    }
    if (reg.data.status !== 'sent') {
      waiting.cancel();
      const words =
        reg.data.code === 'channel.register_rate_limited'
          ? 'Too many tries. Wait a few minutes, then try again.'
          : 'Could not reach this device yet. Try again.';
      return {
        kind: 'answer',
        answer: refused(reg.data.code ?? 'push_not_sent', words),
      };
    }
    waiting.arm(verifyWaitMs);
    const code = await waiting.promise;
    if (code) {
      const confirmed = await verifyPushCode(api, code, await isBraveBrowser(host));
      return { kind: 'answer', answer: confirmed };
    }
    return {
      kind: 'needs_code',
      words: 'Type the 6-digit code from the notification we just sent to this device.',
    };
  } finally {
    waiting?.cancel();
    if (enablingForUser === userId) enablingForUser = null;
  }
}

export async function verifyPushCode(api: ApiClient, code: string, brave = readLocalPushBrave()): Promise<Answer> {
  const clean = code.trim();
  if (!/^\d{6}$/.test(clean)) return refused('code', 'Type the 6-digit code from the notification.', { field: 'code' });
  const ver = await verifyTarget(api, { channel: 'push', code: clean });
  if (!ver.ok) return failed(ver, 'code');
  if (!ver.data.verified) {
    return refused(ver.data.code ?? 'invalid_code', 'That code didn’t match. Try again.', { field: 'code' });
  }
  await setMute(api, 'push', false).catch(() => {});
  return done(brave ? `Alerts are on for this device. ${BRAVE_RESTART_NOTE}` : 'Alerts are on for this device.');
}

/** Turns off push alerts on this device and removes the browser subscription. */
export async function disablePushDevice(api: ApiClient, host: PushHost = browserHost()): Promise<Answer> {
  const removed = await removeTarget(api, 'push');
  await unsubscribeDevice(host);
  clearPushOwner();
  setLocalPushEndpoint(null);
  if (!removed.ok) return failed(removed);
  return done('Alerts are off for this device.');
}

/**
 * Best-effort cleanup before signing out: if this browser holds a push subscription for the outgoing user,
 * remove it both on `svc-notify` and in the browser so another person signing in afterwards never receives their alerts.
 */
export async function disconnectPushForSignOut(api: ApiClient, userId: string, host: PushHost = browserHost()): Promise<void> {
  const ownedHere = readPushOwner() === userId;
  const endpoint = await currentDeviceEndpoint(host);
  if (ownedHere || endpoint !== null) {
    await Promise.race([removeTarget(api, 'push').catch(() => {}), new Promise<void>((resolve) => setTimeout(resolve, 1_500))]);
  }
  await unsubscribeDevice(host);
  clearPushOwner();
  setLocalPushEndpoint(null);
}

/**
 * Keeps browser push ownership isolated across sign-out and account switches:
 * - Signed out (`userId === null`): unsubscribes any browser push subscription owned by a prior user.
 * - Signed in as User B when User A owned this browser's subscription, or when the server target is genuinely absent or
 *   points to a different device: immediately unsubscribes the stale browser subscription.
 * - Preserves the browser subscription when the platform is temporarily `off` or when `push` is muted (in both cases
 *   the server still holds the user's matching verified endpoint).
 */
export async function reconcilePushOwner(
  currentUserId: string | null,
  serverPush?: { readonly state: Telling['ways'][number]['state']; readonly to: string | null } | null,
  host: PushHost = browserHost(),
): Promise<void> {
  const owner = readPushOwner();
  const localEndpoint = await refreshLocalPushEndpoint(host);
  if (currentUserId === null) {
    if (owner !== null || localEndpoint !== null) {
      await unsubscribeDevice(host);
      clearPushOwner();
      setLocalPushEndpoint(null);
    }
    return;
  }
  if (enablingForUser === currentUserId) return;
  if (owner !== null && owner !== currentUserId) {
    await unsubscribeDevice(host);
    clearPushOwner();
    setLocalPushEndpoint(null);
    return;
  }
  if (!serverPush || serverPush.state === 'asked' || serverPush.state === 'off') return;
  if (!localEndpoint) {
    if (owner === currentUserId) clearPushOwner();
    return;
  }
  const serverEndpoint = endpointFromAddress(serverPush.to);
  // Matches both active (`on`) and muted (`not set up` with verified target still on server): keep subscription intact.
  if (serverEndpoint === localEndpoint) {
    writePushOwner(currentUserId);
    return;
  }
  // This browser holds a leftover PushSubscription that does not match the signed-in user's server push target.
  await unsubscribeDevice(host);
  clearPushOwner();
  setLocalPushEndpoint(null);
}
