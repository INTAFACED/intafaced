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
  setCategoryPref,
  targets,
  type CategoryId,
  type CategoryPrefRow,
} from '../../../features/notifications/screen/notify-api';
import { channelState, OUT_OF_APP, type ChannelState, type OutOfApp } from '../../../features/notifications/screen/prefs';
import type { ApiClient, ApiResult } from '../../../shared/api';
import type { Answer, Telling, Way } from '../../plug/person';
import { done, failed, refused } from './parts';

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

export function tellingOf(t: Told): Telling {
  const ways: Telling['ways'] = [
    { way: 'app', state: 'on', to: null, words: 'Always, in What happened.' },
    ...WAYS.map((way) => {
      const { facts, address } = t.channels[way],
        [state, words] = STATE[channelState(way, facts) as Exclude<ChannelState, 'always'>];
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
      const can = (['app', ...WAYS] as const).filter(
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
