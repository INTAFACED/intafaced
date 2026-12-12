import type { MouseEvent } from 'react';
import { Award, Bell, CircleCheck, CircleX, ShieldCheck, type LucideIcon } from 'lucide-react';
import { usePreferences } from '../../../shared/preferences';
import { isTestBuild } from '../../../shared/test-build';
import { Button } from '@intafaced/ui/lit';
import { Icon as KitIcon, Key, Row } from '@intafaced/ui/app';
import { navigate, refusalCopy } from './data';
import { notifyCopy } from './copy';
import type { Notification } from './notify-api';
import { carriesFigure, describe, fullTime, linkFor, whenLabel, type NotifyIcon, type NotifyMarket } from './notify-view';
import type { InboxState } from './use-notifications';

const ICONS: Record<NotifyIcon, LucideIcon> = { fill: CircleCheck, ended: CircleX, verified: ShieldCheck, rank: Award, bell: Bell };

export function NotificationRow({
  item,
  markets,
  now,
  onOpen,
  onNavigate,
}: {
  item: Notification;
  markets: ReadonlyMap<string, NotifyMarket>;
  now: number;
  onOpen: (item: Notification) => void;
  onNavigate?: (href: string) => void;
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
      <span aria-hidden="true">
        <Icon size={18} strokeWidth={2} />
      </span>
      <span className="lt-lines">
        <span data-testid="nf-title">{title}</span>
        {body ? (
          <span data-testid="nf-body" className="lt-hint">
            {body}
          </span>
        ) : null}
      </span>
      <span className="lt-actions">
        <TestFigureTag item={item} />
        <time className="lt-hint" dateTime={item.createdAt} title={fullTime(item.createdAt, timeZone, now)}>
          {label}
        </time>
        {unread ? (
          <span data-testid="nf-dot" className="lt-chip" data-status="done" role="img" aria-label={copy.t('Unread')}>
            <span className="lt-chip-mark" aria-hidden="true" />
          </span>
        ) : null}
      </span>
    </>
  );
  const handle = (event: MouseEvent) => {
    if (unread) onOpen(item);
    if (!href) return;
    onNavigate?.(href);
    if (onNavigate && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      navigate(href);
    }
  };
  return href ? (
    <a data-testid="nf-row" className="lt-row-link" data-span="row" data-unread={unread || undefined} href={href} onClick={handle}>
      {inner}
    </a>
  ) : (
    <Button tone="quiet" data-testid="nf-row" data-unread={unread || undefined} onClick={handle}>
      {inner}
    </Button>
  );
}

export function NotificationCard({
  item,
  markets,
  openLabel,
  fallbackHref,
  onOpen,
}: {
  item: Notification;
  markets: ReadonlyMap<string, NotifyMarket>;
  openLabel: string;
  fallbackHref: string;
  onOpen: (item: Notification) => void;
}) {
  const copy = notifyCopy.useCopy();
  const { timeZone } = usePreferences();
  const { title, body } = describe(item, markets, copy, timeZone);
  return (
    <Row
      testId="nf-row"
      size="card"
      lead={<KitIcon name="mail" small />}
      name={<span data-testid="nf-title">{title}</span>}
      sub={
        <>
          <TestFigureTag item={item} /> {body ? <span data-testid="nf-body">{body}</span> : null}
        </>
      }
      trailing={
        <Key
          variant="grey"
          href={linkFor(item, markets) ?? fallbackHref}
          onFollow={() => {
            if (!item.readAt) onOpen(item);
          }}
        >
          {openLabel}
        </Key>
      }
    />
  );
}

function TestFigureTag({ item }: { item: Pick<Notification, 'params'> }) {
  const copy = notifyCopy.useCopy();
  return isTestBuild() && carriesFigure(item) ? (
    <span data-testid="nf-test" className="lt-test" data-slot="status-tag" data-status="test">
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
      <div data-slot="state-block" data-kind="refused" className="lt-refusal" data-refusal="refused">
        <p className="lt-refusal-title">{words.title}</p>
        <p className="lt-refusal-body">{words.body}</p>
        {words.action ? (
          <a className="lt-button lt-button-secondary" href={words.action.href}>
            {words.action.label}
          </a>
        ) : null}
        {words.reference ? <p className="lt-ref">{words.reference}</p> : null}
      </div>
    );
  }
  return (
    <div data-slot="state-block" data-kind="error" role="alert" className="lt-refusal" data-refusal="unreachable">
      <p className="lt-refusal-title">{copy.t('Couldn’t load your notifications.')}</p>
      <Button tone="secondary" onClick={onRetry}>
        {copy.t('Try again')}
      </Button>
    </div>
  );
}
