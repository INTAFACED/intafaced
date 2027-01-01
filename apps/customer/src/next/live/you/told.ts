/** How we may reach this person. The start asks too: whose messages this browser may show depends on it (`telling.ts`). */
import { NOTIFY_TELEGRAM_STATUS } from '@intafaced/contracts/notify-telegram-procedures';
import type { ApiClient } from '../../../shared/api';
import type { Live } from '../../plug';
import type { Telling } from '../../plug/person';
import { all, derive, live, map, type Store } from '../store';
import type { MakeOwn, Own } from './reads';
import { localPushBrave, localPushEndpoint, readNotifyChannels, type Told } from './telling';
import { tellingOf } from './telling-words';

const SLOW_MS = 60_000;
const WHY = 'Notification settings can’t be read right now.';

export const notificationChannels = (own: MakeOwn, api: () => ApiClient, why: string) =>
  own('alert-ways', (signal) => readNotifyChannels(api(), signal), SLOW_MS, why);

export function createTold(own: MakeOwn, api: () => ApiClient): Own<Told> & { telegram(): void } {
  const channels = notificationChannels(own, api, WHY);
  const telegram = own('telegram', (signal) => api().call(NOTIFY_TELEGRAM_STATUS, undefined, { signal }), SLOW_MS, WHY);
  return {
    now: derive((get) => all([get(channels.now), get(telegram.now)] as const, (c, tg): Told => ({ ...c, telegram: tg }))),
    again() {
      channels.again();
      telegram.again();
    },
    telegram: () => telegram.again(),
  };
}

export const createTelling = (told: Own<Told>, userId: Store<string | null>): Live<Telling> =>
  live<Telling>(
    (get) => get(userId) ?? '',
    (get) => {
      const local = get(localPushEndpoint);
      const endpoint = 'value' in local ? local.value : null;
      const braveFeed = get(localPushBrave);
      const brave = 'value' in braveFeed ? braveFeed.value : false;
      return map(get(told.now), (t) => tellingOf(t, endpoint, undefined, brave));
    },
  );
