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
  removeTarget,
  targets,
  type CategoryId,
  type CategoryPrefRow,
} from '../../../features/notifications/screen/notify-api';
import { channelState, OUT_OF_APP, type ChannelState, type OutOfApp } from '../../../features/notifications/screen/prefs';
import {
  BRAVE_RESTART_NOTE,
  browserHost,
  clearPushOwner,
  currentDeviceEndpoint,
  isBraveBrowser,
  isIosNonStandalone,
  pushDeviceGuidance,
  readPermission,
  readPushOwner,
  unsubscribeDevice,
  writePushOwner,
  type PushHost,
} from '../../../features/notifications/screen/push-device';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Telling, Way } from '../../plug/person';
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
const PUSHED: ReadonlySet<CategoryId> = new Set(['orders', 'price_alerts']);
export const cellOf = (way: Way): CategoryPrefRow['channel'] | null => (way === 'app' ? 'in_app' : way === 'telegram' ? null : way);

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
      // A device hears of these two. A trade in danger comes there always, and everything else never (`PHONE_KINDS` in svc-notify).
      const can = (['app', 'email', 'push', 'sms'] as const).filter(
        (way) => reach.has(way) && (way !== 'push' || PUSHED.has(id)) && mine.some((r) => r.channel === cellOf(way) && r.configured),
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

function endpointFromAddress(address: string | null | undefined): string | null {
  if (!address) return null;
  try {
    const parsed = JSON.parse(address) as { endpoint?: unknown };
    return typeof parsed.endpoint === 'string' && parsed.endpoint.length > 0 ? parsed.endpoint : null;
  } catch {
    return null;
  }
}

/** Whose alerts this browser is turning on right now (`telling-sends.ts`). What it subscribed for that isn't a leftover of anybody. */
let enablingForUser: string | null = null;
export const enabling = {
  begins(user: string): void {
    enablingForUser = user;
  },
  ends(user: string): void {
    if (enablingForUser === user) enablingForUser = null;
  },
};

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
