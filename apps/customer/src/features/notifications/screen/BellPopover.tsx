import { useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { Bell } from 'lucide-react';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-account.css';
import './notifications.css';
import type { BarParts } from '../../../shared/bar-slots';
import { useWhenSet } from '../../../shared/outside';
import { Fail, Icon, Key, Note, Skel } from '@intafaced/ui/app';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger, navigate } from './deps';
import { notifyCopy } from './copy';
import { announceChange } from './notify-api';
import { InboxFailure, InboxRow } from './InboxRow';
import { badgeText, useInboxPolicy, useInboxView, useUnreadCount } from './use-notifications';

const POPOVER_ITEMS = 8;

let lastPath: string | undefined;

export function BellPopover({
  path,
  icon = <Bell size={18} aria-hidden="true" />,
  parts = 'tb',
  openAtStart = false,
}: {
  path?: string;
  parts?: BarParts;
  icon?: ReactNode;
  openAtStart?: boolean;
}) {
  const copy = notifyCopy.useCopy();
  const unread = useUnreadCount();
  const policy = useInboxPolicy();
  const [open, setOpen] = useState(openAtStart);
  const inner = useRef<HTMLDivElement>(null);
  useWhenSet(path ?? null, (next) => {
    if (lastPath !== undefined && lastPath !== next) announceChange();
    lastPath = next;
  });
  const shown = unread ? badgeText(unread, policy.status === 'ready' ? policy.data.unreadCap : null) : unread;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<button type="button" />}
        data-testid="tb-bell"
        className={`${parts}-icon-button ${parts}-bell`}
        aria-label={unread ? copy.t('Notifications, {count} unread', { count: shown ?? 0 }) : copy.t('Notifications')}
      >
        {icon}
        {unread ? <span data-testid="tb-badge" className={`${parts}-badge`} aria-hidden="true" /> : null}
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="end"
        sideOffset={8}
        positionMethod="fixed"
        data-testid="nf-pop"
        className="nf-pop w-[400px] max-w-[calc(100vw-16px)] p-0"
        initialFocus={inner}
      >
        <BellContent unread={unread ?? 0} shown={shown} onClose={() => setOpen(false)} innerRef={inner} />
      </PopoverContent>
    </Popover>
  );
}

function BellContent({
  unread,
  shown,
  onClose,
  innerRef,
}: {
  unread: number;
  shown: string | number | null;
  onClose: () => void;
  innerRef: RefObject<HTMLDivElement | null>;
}) {
  const copy = notifyCopy.useCopy();
  const { inbox, state, markets } = useInboxView({ limit: POPOVER_ITEMS, unreadOnly: false });
  const anyUnread = state.status === 'ready' ? state.items.some((item) => !item.readAt) : unread > 0;
  const now = Date.now();
  const follow = (event: MouseEvent<HTMLElement>) => {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
    if (!link) return;
    onClose();
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      navigate(link.getAttribute('href') ?? '/notifications');
    }
  };
  return (
    <div className="nf-pop__inner app-scope" data-system="app" ref={innerRef} tabIndex={-1} onClick={follow}>
      <div className="app-panel__head">
        <span className="nf-pop__heading">
          <PopoverTitle data-testid="nf-pop__title" className="app-head">
            {copy.t('Notifications')}
          </PopoverTitle>
          {unread && shown ? (
            <span data-testid="nf-pop__count" className="app-panel__count">
              {copy.t('{count} new', { count: shown })}
            </span>
          ) : null}
        </span>
        <Key
          variant="quiet"
          aria-disabled={!anyUnread || state.status !== 'ready' || undefined}
          onClick={(event) => {
            event.stopPropagation();
            if (anyUnread && state.status === 'ready') void inbox.readAll();
          }}
        >
          {copy.t('Mark all as read')}
        </Key>
      </div>
      <div className="nf-pop__body">
        {state.status === 'loading' ? (
          <div role="status" data-kind="loading">
            <Skel rows={3} label={copy.t('Latest notifications')} />
          </div>
        ) : state.status === 'failed' ? (
          <InboxFailure state={state} onRetry={inbox.reload} />
        ) : state.items.length === 0 ? (
          <Note center disc="check" name={copy.t("You're all caught up.")} sub={copy.t('Caught up body')} />
        ) : (
          <ul className="app-rows" aria-label={copy.t('Latest notifications')}>
            {state.items.slice(0, POPOVER_ITEMS).map((item) => (
              <li key={item.id}>
                <InboxRow item={item} markets={markets} now={now} onOpen={(row) => inbox.read(row.id)} />
              </li>
            ))}
          </ul>
        )}
        {inbox.actionFailed && state.status === 'ready' ? <Fail name={copy.t('Couldn’t update your notifications.')} /> : null}
      </div>
      <div className="app-pfoot app-pfoot--center">
        <a data-testid="nf-pop__all" className="app-link" href="/notifications">
          {copy.t('See all notifications')}
          <Icon name="chev" small />
        </a>
      </div>
    </div>
  );
}
