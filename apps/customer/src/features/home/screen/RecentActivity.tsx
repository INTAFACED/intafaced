import { ActivityList, ActivityRow, AssetIcon } from '@intafaced/ui/lit';
import { dayTime } from './clock';
import { homeCopy } from './copy';
import {
  classifyRefusal,
  detailHref,
  fmtAmount,
  groupActivity,
  refusalCopy,
  type ActivityFeed,
  type ActivityItem,
  type Loadable,
} from './deps';
import { HOME_LINKS } from './links';
import { Ghost, StateBlock } from './volt-parts';
import { usePreferences } from '../../../shared/preferences';
import { RECENT_ACTIVITY_LIMIT_UNSET } from '@intafaced/contracts/home-work-items';
import type { ActivityLimit } from './recent-activity-limit';

const LABEL = {
  deposit: 'Activity deposit',
  welcome_funds: 'Activity welcome_funds',
  transfer_in: 'Activity transfer_in',
  transfer_out: 'Activity transfer_out',
  trade: 'Activity trade',
  convert: 'Activity convert',
  fee: 'Activity fee',
  payment: 'Activity payment',
  withdrawal: 'Activity withdrawal',
  space_move: 'Activity space_move',
  earn: 'Activity earn',
  staking: 'Activity staking',
  reward: 'Activity reward',
  order_hold: 'Activity order_hold',
  order_release: 'Activity order_release',
  other: 'Activity other',
} as const satisfies Record<ActivityItem['kind'], string>;

export function RecentActivity({
  activity,
  limit,
  hidden,
  testId,
}: {
  activity: Loadable<ActivityFeed>;
  limit: ActivityLimit;
  hidden: boolean;
  testId?: string;
}) {
  const { t } = homeCopy.useCopy();
  const { timeZone } = usePreferences();
  return (
    <section data-testid={testId} className="lt-stack" aria-labelledby="home-activity-title">
      <div className="lt-title-row">
        <h2 id="home-activity-title">{t('Recent activity')}</h2>
        {activity.status === 'ready' && limit.state !== 'loading' ? (
          <a className="lt-link" href={HOME_LINKS.activity}>
            {t('See all')}
          </a>
        ) : null}
      </div>
      {limit.state === 'unset' ? (
        <StateBlock
          kind="refused"
          title={t('Activity limit unset')}
          body={t('Activity limit unset body')}
          code={RECENT_ACTIVITY_LIMIT_UNSET}
        />
      ) : limit.state === 'failed' ? (
        <StateBlock kind="error" title={t('Couldn’t load your activity')} onRetry={limit.retry} retryLabel={t('Try again')} />
      ) : activity.status === 'loading' || limit.state === 'loading' ? (
        <div data-testid="home-activity" aria-hidden="true">
          <div data-testid="home-activity__row">
            <Ghost shape="rows" count={3} />
          </div>
        </div>
      ) : activity.status === 'empty' ? (
        <StateBlock kind="empty" title={t('No activity yet')} body={t('No activity body')} />
      ) : activity.status === 'ready' ? (
        <div data-testid="home-activity">
          <ActivityList label={t('Recent activity')}>
            {groupActivity(activity.data.items)
              .groups.slice(0, limit.count)
              .map((group) => {
                const item = group.main;
                return (
                  <ActivityRow
                    key={group.id}
                    icon={<AssetIcon asset={item.asset} />}
                    title={t(LABEL[item.kind])}
                    time={dayTime(item.postedAt, timeZone) ?? ''}
                    amount={`${item.direction === 'in' ? '+' : '−'}${fmtAmount(item.amount, { places: 18 })} ${item.asset}`}
                    direction={item.direction}
                    href={detailHref(group)}
                    hidden={hidden}
                    marks={{
                      row: { 'data-testid': 'home-activity__row', 'data-dir': item.direction },
                      title: { 'data-testid': 'home-activity__kind' },
                      time: { 'data-testid': 'home-activity__when' },
                      amount: { 'data-testid': 'home-activity__amount' },
                    }}
                  />
                );
              })}
          </ActivityList>
        </div>
      ) : activity.status === 'error' ? (
        <StateBlock kind="error" title={t('Couldn’t load your activity')} onRetry={activity.retry} retryLabel={t('Try again')} />
      ) : (
        <Refused code={activity.code} />
      )}
    </section>
  );
}

function Refused({ code }: { code: string }) {
  const { t } = homeCopy.useCopy();
  if (classifyRefusal(code) === 'verify')
    return <StateBlock kind="empty" title={t('Activity after verify')} body={t('Activity after verify body')} />;
  const copy = refusalCopy(code);
  return <StateBlock kind="refused" title={copy.title} body={copy.body} code={copy.reference} action={copy.action} />;
}
