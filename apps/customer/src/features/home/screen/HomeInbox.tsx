import { useRef } from 'react';
import { useInterval, useWhenSet } from '../../../shared/outside';
import { commandCopy } from './command-copy';
import { NotificationCard, useInboxView, type Notification } from './deps';
import { HOME_LINKS } from './links';
import { shownInNeedsYou, type NeedsYouShown } from './work-list';

const REREAD_MS = 60_000;

export function useLatestNotice(needsYou: NeedsYouShown | null) {
  const { inbox, state, markets } = useInboxView({ limit: 2 + (needsYou?.noticeKeys.size ?? 0), unreadOnly: true });
  useInterval(() => inbox.reload(), REREAD_MS);
  const code = state.status === 'failed' ? state.failure.code : null;
  useWhenSet(code || null, (unread) => console.warn(`home inbox: unread (${unread})`));
  const last = useRef<readonly Notification[]>([]);
  if (state.status === 'ready') last.current = state.items;
  else if (state.status === 'failed') last.current = [];
  const latest = last.current.find((item) => item.kind !== 'identity.kyc.approved' && !shownInNeedsYou(item, needsYou));
  const waits = needsYou !== null && !needsYou.settled;
  return {
    reading: waits || (state.status === 'loading' && last.current.length === 0),
    latest: latest && !waits ? latest : null,
    markets,
    read: inbox.read,
  };
}

export function HomeInbox({ notice }: { notice: ReturnType<typeof useLatestNotice> }) {
  const { t } = commandCopy.useCopy();
  const { latest, markets, read } = notice;
  return latest ? (
    <div data-testid="home-inbox">
      <NotificationCard
        item={latest}
        markets={markets}
        openLabel={t('Open')}
        fallbackHref={HOME_LINKS.inbox}
        onOpen={(row) => read(row.id)}
      />
    </div>
  ) : null;
}
