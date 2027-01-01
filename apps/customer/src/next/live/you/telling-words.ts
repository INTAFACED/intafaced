/** What this person hears from us and where, in words. Only the page that tells it needs them, so they stand apart from what the start asks (`telling.ts`). */
import type { CategoryId, CategoryPrefRow } from '../../../features/notifications/screen/notify-api';
import { channelState, type ChannelState } from '../../../features/notifications/screen/prefs';
import { browserHost, readPermission, type PushHost } from '../../../features/notifications/screen/push-device';
import { BRAVE_RESTART_NOTE, isIosNonStandalone, pushDeviceGuidance } from '../../../features/notifications/screen/push-guidance';
import type { Telling, Way } from '../../plug/person';
import { hearers, readLocalPushBrave, readLocalPushEndpoint, type Told } from './telling';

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

/** What each part holds, so that nobody switches off more than they think. A stop that filled and a margin that runs low come with the orders. */
const ABOUT: Readonly<Record<CategoryId, string>> = {
  security: 'Sign-ins, protection and devices',
  orders: 'Orders, stops and low margin',
  price_alerts: 'Price alerts',
  promotions: 'Offers and rewards',
  news: 'App updates',
  status: 'Maintenance and outages',
};
const STATE: Readonly<Record<Exclude<ChannelState, 'always'>, readonly [Telling['ways'][number]['state'], string]>> = {
  platformOff: ['off', 'Channel unavailable.'],
  noTarget: ['not set up', 'No address yet.'],
  unverified: ['asked', 'Enter the verification code.'],
  muted: ['not set up', 'You turned it off.'],
  on: ['on', 'On.'],
};
const TELEGRAM_LOST = 'Telegram doesn’t pass our messages on to you. Unblock our bot there, or write to it.';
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
      const { facts, address, devices } = t.channels[way],
        [state, words] = STATE[channelState(way, facts) as Exclude<ChannelState, 'always'>];
      if (way === 'push') {
        const hear = hearers(address, devices);
        const here = Boolean(thisDeviceEndpoint && hear.includes(thisDeviceEndpoint));
        const others = state === 'on' ? hear.length - (here ? 1 : 0) : 0;
        const step = state !== 'off' && !here ? pushDeviceStep(host) : null;
        const note = state !== 'off' && brave ? BRAVE_RESTART_NOTE : null;
        return {
          way,
          state,
          to: address,
          words,
          here,
          others,
          ...(devices ? { devices } : {}),
          ...(step ? { step } : {}),
          ...(note ? { note } : {}),
        };
      }
      return { way, state, to: address, words };
    }),
    t.telegram.state === 'off' || t.telegram.test
      ? { way: 'telegram', state: 'off', to: null, words: 'Channel unavailable.' }
      : t.telegram.state === 'linked'
        ? t.telegram.lost
          ? {
              way: 'telegram',
              state: 'not set up',
              to: t.telegram.handle,
              words: 'Your chat doesn’t take our messages.',
              step: TELEGRAM_LOST,
            }
          : { way: 'telegram', state: 'on', to: t.telegram.handle, words: 'On.' }
        : { way: 'telegram', state: 'not set up', to: null, words: 'Not linked yet.' },
  ];
  const reach = new Set(ways.filter((w) => w.state === 'on').map((w) => w.way));
  return {
    ways,
    about: (Object.keys(ABOUT) as CategoryId[]).flatMap((id) => {
      const mine = t.rows.filter((r) => r.category === id);
      if (!mine.length) return [];
      // A device hears of these two. A trade in danger and a bill that didn't go out come there always, and everything else never (`PHONE_KINDS` in svc-notify).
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
