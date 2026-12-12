import { Icon, Skel, type IconName } from '@intafaced/ui/app';
import { RECENT_ACTIVITY_LIMIT_UNSET } from '@intafaced/contracts/home-work-items';
import { usePreferences } from '../../../shared/preferences';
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
import type { ActivityLimit } from './recent-activity-limit';
import { AppState, HomePanel, Shown } from './app-parts';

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

const ICON: Partial<Record<ActivityItem['kind'], IconName>> = {
  deposit: 'deposit',
  welcome_funds: 'deposit',
  withdrawal: 'withdraw',
  trade: 'trade',
  convert: 'trade',
  transfer_out: 'send',
  transfer_in: 'receive',
  payment: 'pay',
};

export function ActivityPanel({ activity, limit, hidden }: { activity: Loadable<ActivityFeed>; limit: ActivityLimit; hidden: boolean }) {
  const { t } = homeCopy.useCopy();
  const { timeZone } = usePreferences();
  const ready = activity.status === 'ready' && limit.state !== 'loading';
  return (
    <HomePanel
      id="home-activity-title"
      title={t('Recent activity')}
      action={
        ready ? (
          <a className="app-link" href={HOME_LINKS.activity}>
            {t('Assets')}
          </a>
        ) : undefined
      }
    >
      {limit.state === 'unset' ? (
        <AppState
          kind="refused"
          title={t('Activity limit unset')}
          body={t('Activity limit unset body')}
          code={RECENT_ACTIVITY_LIMIT_UNSET}
        />
      ) : limit.state === 'failed' ? (
        <AppState kind="error" title={t('Couldn’t load your activity')} onRetry={limit.retry} retryLabel={t('Try again')} />
      ) : activity.status === 'loading' || limit.state === 'loading' ? (
        <div data-testid="home-activity" aria-hidden="true">
          <Skel rows={3} label={t('Recent activity')} />
        </div>
      ) : activity.status === 'empty' ? (
        <AppState kind="empty" title={t('No activity yet')} body={t('No activity body')} />
      ) : activity.status === 'ready' ? (
        <div data-testid="home-activity">
          <ul className="app-rows" aria-label={t('Recent activity')}>
            {groupActivity(activity.data.items)
              .groups.slice(0, limit.count)
              .map((group) => {
                const item = group.main;
                const amount = `${item.direction === 'in' ? '+' : '−'}${fmtAmount(item.amount, { places: 18 })} ${item.asset}`;
                return (
                  <li key={group.id}>
                    <a className="app-row" href={detailHref(group)} data-testid="home-activity__row" data-dir={item.direction}>
                      <span className="app-row__lead">
                        <Icon name={ICON[item.kind] ?? (item.direction === 'in' ? 'receive' : 'send')} small />
                      </span>
                      <span className="app-row__main">
                        <span className="app-row__name" data-testid="home-activity__kind">
                          {t(LABEL[item.kind])}
                        </span>
                        <span className="app-row__sub" data-testid="home-activity__when">
                          {dayTime(item.postedAt, timeZone) ?? ''}
                        </span>
                      </span>
                      <span className="app-row__end">
                        <span className={`app-row__value app-num${item.direction === 'in' && !hidden ? ' app-gain' : ''}`}>
                          <Shown value={amount} hidden={hidden} slot="amount" testId="home-activity__amount" />
                        </span>
                      </span>
                    </a>
                  </li>
                );
              })}
          </ul>
        </div>
      ) : activity.status === 'error' ? (
        <AppState kind="error" title={t('Couldn’t load your activity')} onRetry={activity.retry} retryLabel={t('Try again')} />
      ) : (
        <Refused code={activity.code} />
      )}
    </HomePanel>
  );
}

function Refused({ code }: { code: string }) {
  const { t } = homeCopy.useCopy();
  if (classifyRefusal(code) === 'verify')
    return <AppState kind="empty" title={t('Activity after verify')} body={t('Activity after verify body')} />;
  const copy = refusalCopy(code);
  return <AppState kind="refused" title={copy.title} body={copy.body} code={copy.reference} action={copy.action} />;
}
