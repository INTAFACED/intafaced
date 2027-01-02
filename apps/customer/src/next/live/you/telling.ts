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
  keepDevice,
  mutePrefs,
  removeTarget,
  targets,
  type CategoryPrefRow,
} from '../../../features/notifications/screen/notify-api';
import { OUT_OF_APP, type OutOfApp } from '../../../features/notifications/screen/prefs';
import {
  browserHost,
  clearPushOwner,
  currentDeviceEndpoint,
  isBraveBrowser,
  readPushOwner,
  unsubscribeDevice,
  writePushOwner,
  type PushHost,
} from '../../../features/notifications/screen/push-device';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Telling } from '../../plug/person';
import { cell } from '../cell';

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

export const setLocalPushEndpoint = (endpoint: string | null): void => {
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

export interface NotifyChannels {
  readonly channels: Record<OutOfApp, Pick<ChannelView, 'facts' | 'address' | 'devices'>>;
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

export function endpointFromAddress(address: string | null | undefined): string | null {
  if (!address) return null;
  try {
    const parsed = JSON.parse(address) as { endpoint?: unknown };
    return typeof parsed.endpoint === 'string' && parsed.endpoint.length > 0 ? parsed.endpoint : null;
  } catch {
    return null;
  }
}

/** The devices that hear us, by their endpoint. Of somebody with none it is the one that was asked and hasn't said yes. */
export function hearers(address: string | null | undefined, devices: readonly string[] = []): readonly string[] {
  const asked = endpointFromAddress(address);
  return devices.length || !asked ? devices : [asked];
}

/** Whose alerts this browser is turning on right now (`telling-sends.ts`). What it subscribed for that isn't a leftover of anybody. */
let enablingFor: { readonly user: string; readonly until: number } | null = null;
/** What the service said before the yes can still arrive after it, and doesn't know this browser yet. */
const OLD_ANSWER_MS = 30_000;
export const enabling = {
  begins(user: string): void {
    enablingFor = { user, until: Infinity };
  },
  ends(user: string): void {
    if (enablingFor?.user === user) enablingFor = { user, until: Date.now() + OLD_ANSWER_MS };
  },
};

/**
 * Best-effort cleanup before signing out: if this browser holds a push subscription for the outgoing user,
 * remove it both on `svc-notify` and in the browser so another person signing in afterwards never receives their alerts.
 */
export async function disconnectPushForSignOut(api: ApiClient, host: PushHost = browserHost()): Promise<void> {
  const endpoint = await currentDeviceEndpoint(host);
  // Only this browser goes silent. Their phone still hears of a trade in danger after they signed out on a computer.
  if (endpoint !== null) {
    await Promise.race([removeTarget(api, 'push', endpoint).catch(() => {}), new Promise<void>((resolve) => setTimeout(resolve, 1_500))]);
  }
  await unsubscribeDevice(host);
  clearPushOwner();
  setLocalPushEndpoint(null);
}

/** Who has told the service this already, since the page opened. A failed call is made again with the next news. */
let kept: string | null = null;
/** Whether the service knows this device as theirs. */
async function keepHearing(api: ApiClient, user: string, endpoint: string): Promise<'kept' | 'kept before' | 'not theirs' | 'no answer'> {
  const name = `${user} ${endpoint}`;
  if (kept === name) return 'kept before';
  kept = name;
  const answer = await keepDevice(api, endpoint).catch(() => null);
  if (answer?.ok) return answer.data.kept ? 'kept' : 'not theirs';
  if (kept === name) kept = null;
  return 'no answer';
}

/**
 * Keeps browser push ownership isolated across sign-out and account switches:
 * - Signed out (`userId === null`): unsubscribes any browser push subscription owned by a prior user.
 * - Signed in as User B when User A owned this browser's subscription, or when the server target is genuinely absent or
 *   points to a different device: immediately unsubscribes the stale browser subscription.
 * - Preserves the browser subscription when the platform is temporarily `off` or when `push` is muted (in both cases
 *   the server still holds the user's matching verified endpoint).
 * True: the service didn't name this device as one that hears, and does from now on, so what it said is to be read again.
 */
export async function reconcilePushOwner(
  currentUserId: string | null,
  serverPush?: {
    readonly state: Telling['ways'][number]['state'];
    readonly to: string | null;
    readonly devices?: readonly string[];
  } | null,
  host: PushHost = browserHost(),
  api: ApiClient | null = null,
): Promise<boolean> {
  const owner = readPushOwner();
  const localEndpoint = await refreshLocalPushEndpoint(host);
  if (currentUserId === null) {
    kept = null;
    if (owner !== null || localEndpoint !== null) {
      await unsubscribeDevice(host);
      clearPushOwner();
      setLocalPushEndpoint(null);
    }
    return false;
  }
  if (enablingFor?.user === currentUserId && Date.now() < enablingFor.until) return false;
  if (owner !== null && owner !== currentUserId) {
    await unsubscribeDevice(host);
    clearPushOwner();
    setLocalPushEndpoint(null);
    return false;
  }
  if (!serverPush || serverPush.state === 'asked' || serverPush.state === 'off') return false;
  if (!localEndpoint) {
    if (owner === currentUserId) clearPushOwner();
    return false;
  }
  // One of theirs, whether it is active (`on`), muted (`not set up`, and the service still has it) or still waits for its code: keep it.
  if (endpointFromAddress(serverPush.to) === localEndpoint || serverPush.devices?.includes(localEndpoint)) {
    writePushOwner(currentUserId);
    // The service ends a device with its sign-in, so this one says which one it is in.
    if (api) await keepHearing(api, currentUserId, localEndpoint);
    return false;
  }
  // Not named: it may be one of theirs that hasn't said yet which sign-in it is in. Only the service knows.
  if (api) {
    const is = await keepHearing(api, currentUserId, localEndpoint);
    if (is === 'kept') writePushOwner(currentUserId);
    if (is === 'kept' || is === 'no answer') return is === 'kept';
  }
  // This browser holds a leftover PushSubscription that does not match the signed-in user's server push target.
  await unsubscribeDevice(host);
  clearPushOwner();
  setLocalPushEndpoint(null);
  return false;
}
