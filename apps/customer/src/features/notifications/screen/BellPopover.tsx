import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { Bell } from 'lucide-react';
import './notifications.css';
import { useWhenSet } from '../../../shared/outside';
import { Button, Popover, PopoverContent, PopoverTitle, PopoverTrigger, StateBlock, navigate } from './deps';
import { notifyCopy } from './copy';
import { announceChange } from './notify-api';
import { InboxFailure, NotificationRow } from './NotificationRow';
import { Loading } from './parts';
import { badgeText, useInboxPolicy, useInboxView, useUnreadCount } from './use-notifications';

const POPOVER_ITEMS = 8;

let lastPath: string | undefined;

export function BellPopover({ path, icon = <Bell size={18} aria-hidden="true" /> }: { path?: string; icon?: ReactNode }) {
  const copy = notifyCopy.useCopy();
  const unread = useUnreadCount();
  const policy = useInboxPolicy();
  const [open, setOpen] = useState(false);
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
        className="tb-icon-button tb-bell"
        aria-label={unread ? copy.t('Notifications, {count} unread', { count: shown ?? 0 }) : copy.t('Notifications')}
      >
        {icon}
        {unread ? <span data-testid="tb-badge" className="tb-badge" aria-hidden="true" /> : null}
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
  return (
    <div className="nf-pop__inner" ref={innerRef} tabIndex={-1}>
      <div className="nf-pop__head">
        <PopoverTitle data-testid="nf-pop__title" className="nf-pop__title">
          {copy.t('Notifications')}
        </PopoverTitle>
        {unread && shown ? (
          <span data-testid="nf-pop__count" className="nf-pop__count">
            {copy.t('{count} new', { count: shown })}
          </span>
        ) : null}
        <Button tone="quiet" size="sm" disabled={!anyUnread || state.status !== 'ready'} onClick={() => void inbox.readAll()}>
          {copy.t('Mark all as read')}
        </Button>
      </div>
      <div className="nf-pop__body">
        {state.status === 'loading' ? (
          <Loading rows={3} label={copy.t('Latest notifications')} className="nf-pop__loading" />
        ) : state.status === 'failed' ? (
          <InboxFailure state={state} onRetry={inbox.reload} />
        ) : state.items.length === 0 ? (
          <StateBlock kind="empty" title={copy.t("You're all caught up.")} body={copy.t('Caught up body')} />
        ) : (
          <ul className="nf-list" aria-label={copy.t('Latest notifications')}>
            {state.items.slice(0, POPOVER_ITEMS).map((item) => (
              <li key={item.id}>
                <NotificationRow item={item} markets={markets} now={now} onOpen={(row) => inbox.read(row.id)} onNavigate={onClose} />
              </li>
            ))}
          </ul>
        )}
        {inbox.actionFailed && state.status === 'ready' ? (
          <p className="nf-pop__note" role="alert">
            {copy.t('Couldn’t update your notifications.')}
          </p>
        ) : null}
      </div>
      <div className="nf-pop__foot">
        <a
          data-testid="nf-pop__all"
          className="nf-pop__all"
          href="/notifications"
          onClick={(event) => {
            onClose();
            if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
              event.preventDefault();
              navigate('/notifications');
            }
          }}
        >
          {copy.t('See all')}
        </a>
      </div>
    </div>
  );
}
