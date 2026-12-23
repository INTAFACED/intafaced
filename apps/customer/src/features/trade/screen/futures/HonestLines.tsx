import { InfoTip } from '@intafaced/ui/lit';
import { usePractice } from '../../../../shared/practice';
import { usePreferences } from '../../../../shared/preferences';
import { clockTime, weekdayLong } from '../../../../shared/time';
import { deskName } from '../../venue/desk-name';
import type { VenueAccount } from '../../venue/VenueKit';
import type { VenueMarket } from '../../venue-api';
import { DAYS_REPLAYED, useAccountLasts, type AccountLasts, type OrderAsked } from './account-lasts';
import { FEWEST_DAYS, type Lasts } from './account-replay';
import { honestLinesCopy } from './honest-lines-copy';

type Words = ReturnType<typeof honestLinesCopy.useCopy>['t'];

const daysOf = (t: Words, lasts: Lasts): string | null =>
  lasts.is === 'day' ? String(lasts.days) : lasts.is === 'over' ? t('Over', { days: String(lasts.days) }) : null;

/** What the line shows, and what a screen reader says where the arrow alone would say nothing. */
export function lastsWords(t: Words, { now, after }: AccountLasts): { shown: string; said?: string } | null {
  if (now.lasts.is === 'too_few_days' || after.lasts.is === 'too_few_days') {
    const coins = [...new Set([...now.leftOut, ...after.leftOut])].map(deskName).join(', ');
    return { shown: t('Too few days', { fewest: String(FEWEST_DAYS), coins }) };
  }
  const before = daysOf(t, now.lasts);
  const days = daysOf(t, after.lasts);
  const count = (lasts: Lasts) => ('days' in lasts ? lasts.days : 0);
  if (days === null) {
    if (before === null) return null;
    return { shown: t('Nothing left', { days: before, count: count(now.lasts) }), said: t('Nothing left said', { days: before }) };
  }
  if (before === null) return { shown: t('Days', { days, count: count(after.lasts) }) };
  if (before === days) return { shown: t('Days as now', { days, count: count(after.lasts) }) };
  return {
    shown: t('Days before and after', { before, days, count: count(after.lasts) }),
    said: t('Days before and after said', { before, days }),
  };
}

interface LastsAsked {
  readonly owner: string;
  readonly account: Pick<VenueAccount, 'positions' | 'openOrders'>;
  readonly order: OrderAsked;
  readonly bringsStop: boolean;
}

/** Only practice trading serves the real market's past prices; those of a test network mean nothing. */
export function AccountLastsRow(asked: LastsAsked) {
  return usePractice() ? <CountedRow {...asked} /> : null;
}

/** Its place is kept while it counts, so that the number moves nothing when it comes. Without a number there is no row. */
function CountedRow({ owner, account, order, bringsStop }: LastsAsked) {
  const { t } = honestLinesCopy.useCopy();
  const counted = useAccountLasts(owner, account, order);
  const lasts = counted.status === 'ready' ? counted.data : null;
  const words = lasts && lastsWords(t, lasts);
  if (counted.status !== 'loading' && !words) return null;
  const leftOut = lasts && words && lasts.after.lasts.is !== 'too_few_days' ? lasts.after.leftOut : [];
  const coins = leftOut.map(deskName).join(', ');
  return (
    <div style={words ? undefined : { visibility: 'hidden' }}>
      <dt>
        {t('Forced close')}{' '}
        <InfoTip
          label={t('What it is label')}
          text={t('What it is', { starts: String(lasts?.after.starts || lasts?.now.starts || DAYS_REPLAYED) })}
        />
      </dt>
      <dd className="lt-num" data-line="account-lasts" data-counted={words ? 'yes' : 'no'}>
        <span aria-hidden={words?.said ? true : undefined}>{words?.shown}</span>
        {words?.said ? <span className="lit-sr">{words.said}</span> : null}
        {coins ? <span className="lt-kv-note">{t('Left out', { coins, fewest: String(FEWEST_DAYS) })}</span> : null}
        {bringsStop ? <span className="lt-kv-note">{t('Own stop')}</span> : null}
      </dd>
    </div>
  );
}

/** What the venue calls the home market of US shares. */
const US_SHARES = 'US stock market';

/** While a share's, an index's or a commodity's home exchange is shut, by the calendar the desk uses. It never says that a price is right or wrong. */
export function HomeShutRow({ session }: { session: VenueMarket['session'] }) {
  const { t } = honestLinesCopy.useCopy();
  const { timeZone } = usePreferences();
  if (!session.known || session.value.state === 'open' || session.value.schedule?.covers === 'currencies') return null;
  const { homeMarket, reopensAt } = session.value;
  const opens = reopensAt === null ? Number.NaN : Date.parse(reopensAt);
  if (opens <= Date.now()) return null;
  const home = homeMarket === US_SHARES ? t('Wall Street') : homeMarket;
  return (
    <div>
      <dt>{t('Home exchange')}</dt>
      <dd data-line="home-shut">
        {Number.isNaN(opens)
          ? t('Shut', { home })
          : t('Shut until', { home, day: weekdayLong(opens, timeZone), time: clockTime(opens, timeZone) })}
      </dd>
    </div>
  );
}
