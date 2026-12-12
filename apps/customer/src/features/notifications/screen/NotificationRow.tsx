import type { MouseEvent } from 'react';
import { Award, Bell, CircleCheck, CircleX, ShieldCheck, type LucideIcon } from 'lucide-react';
import { usePreferences } from '../../../shared/preferences';
import { isTestBuild } from '../../../shared/test-build';
import { Button } from '@intafaced/ui/lit';
import { navigate } from './data';
import { notifyCopy } from './copy';
import type { Notification } from './notify-api';
import { carriesFigure, describe, fullTime, linkFor, whenLabel, type NotifyIcon, type NotifyMarket } from './notify-view';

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

export function TestFigureTag({ item }: { item: Pick<Notification, 'params'> }) {
  const copy = notifyCopy.useCopy();
  return isTestBuild() && carriesFigure(item) ? (
    <span data-testid="nf-test" className="lt-test" data-slot="status-tag" data-status="test">
      {copy.t('TEST')}
    </span>
  ) : null;
}
