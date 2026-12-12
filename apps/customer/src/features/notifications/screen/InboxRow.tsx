import { Award, Bell, CircleCheck, CircleX, ShieldCheck, type LucideIcon } from 'lucide-react';
import { Fail, Key, Note } from '@intafaced/ui/app';
import { usePreferences } from '../../../shared/preferences';
import { isTestBuild } from '../../../shared/test-build';
import { notifyCopy } from './copy';
import { refusalCopy } from './data';
import type { Notification } from './notify-api';
import { carriesFigure, describe, fullTime, linkFor, whenLabel, type NotifyIcon, type NotifyMarket } from './notify-view';
import type { InboxState } from './use-notifications';

const ICONS: Record<NotifyIcon, LucideIcon> = { fill: CircleCheck, ended: CircleX, verified: ShieldCheck, rank: Award, bell: Bell };

export function InboxRow({
  item,
  markets,
  now,
  onOpen,
}: {
  item: Notification;
  markets: ReadonlyMap<string, NotifyMarket>;
  now: number;
  onOpen: (item: Notification) => void;
}) {
  const copy = notifyCopy.useCopy();
  const { timeZone } = usePreferences();
  const { title, body, icon } = describe(item, markets, copy, timeZone);
  const Icon = ICONS[icon];
  const href = linkFor(item, markets);
  const unread = !item.readAt;
  const label = whenLabel(item.createdAt, now, timeZone, copy);
  const inner = (
    <>
      <span className="app-row__lead" aria-hidden="true">
        <Icon size={16} strokeWidth={2} />
      </span>
      <span className="app-row__main">
        <span className="app-row__name" data-testid="nf-title">
          {title}
        </span>
        {body ? (
          <span className="app-row__sub" data-testid="nf-body">
            {body}
          </span>
        ) : null}
      </span>
      <span className="app-row__end">
        <TestFigureTag item={item} />
        <time className="app-row__note" dateTime={item.createdAt} title={fullTime(item.createdAt, timeZone, now)}>
          {label}
        </time>
        {unread ? <span data-testid="nf-dot" className="app-unread" role="img" aria-label={copy.t('Unread')} /> : null}
      </span>
    </>
  );
  const handle = () => {
    if (unread) onOpen(item);
  };
  return href ? (
    <a data-testid="nf-row" className="app-row" data-unread={unread || undefined} href={href} onClick={handle}>
      {inner}
    </a>
  ) : (
    <button type="button" data-testid="nf-row" className="app-row" data-unread={unread || undefined} onClick={handle}>
      {inner}
    </button>
  );
}

export function TestFigureTag({ item }: { item: Pick<Notification, 'params'> }) {
  const copy = notifyCopy.useCopy();
  return isTestBuild() && carriesFigure(item) ? (
    <span data-testid="nf-test" data-status="test" className="app-tag app-tag--test">
      {copy.t('TEST')}
    </span>
  ) : null;
}

export function InboxFailure({ state, onRetry }: { state: Extract<InboxState, { status: 'failed' }>; onRetry: () => void }) {
  const copy = notifyCopy.useCopy();
  const { failure } = state;
  if (failure.code && (failure.reason === 'forbidden' || failure.reason === 'error')) {
    const words = refusalCopy(failure.code);
    return (
      <Note
        center
        disc="bell"
        name={words.title}
        sub={
          <>
            {words.body}
            {words.reference ? (
              <>
                {' '}
                <small className="app-mono">{words.reference}</small>
              </>
            ) : null}
          </>
        }
        keys={
          words.action ? (
            <a className="app-link" href={words.action.href}>
              {words.action.label}
            </a>
          ) : undefined
        }
      />
    );
  }
  return (
    <Fail
      name={copy.t('Couldn’t load your notifications.')}
      action={
        <Key variant="quiet" onClick={onRetry}>
          {copy.t('Try again')}
        </Key>
      }
    />
  );
}
