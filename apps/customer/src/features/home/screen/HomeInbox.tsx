import { useRef, useState } from 'react';
import { useInterval, useWhenSet } from '../../../shared/outside';
import { homeCopy } from './copy';
import { NotificationRow, useInboxView, type Notification } from './deps';
import { HOME_LINKS } from './links';
import { shownInNeedsYou, type NeedsYouShown } from './work-list';

const REREAD_MS = 60_000;

export function HomeInbox({ needsYou = null }: { needsYou?: NeedsYouShown | null }) {
  const { t } = homeCopy.useCopy();
  const { inbox, state, markets } = useInboxView({ limit: 1 + (needsYou?.noticeKeys.size ?? 0), unreadOnly: false });
  const [now, setNow] = useState(() => Date.now());
  useInterval(() => {
    setNow(Date.now());
    inbox.reload();
  }, REREAD_MS);
  const code = state.status === 'failed' ? state.failure.code : null;
  useWhenSet(code || null, (unread) => console.warn(`home inbox: unread (${unread})`));
  const last = useRef<readonly Notification[]>([]);
  if (state.status === 'ready') last.current = state.items;
  else if (state.status === 'failed') last.current = [];
  const latest = last.current.find((item) => !shownInNeedsYou(item, needsYou));
  if (!latest || (needsYou !== null && !needsYou.settled)) return null;
  return (
    <section data-testid="home-inbox" className="lt-stack" aria-labelledby="home-inbox-title">
      <div className="lt-title-row">
        <h2 id="home-inbox-title">{t('Latest in your inbox')}</h2>
        <a className="lt-link" href={HOME_LINKS.inbox}>
          {t('See all')}
        </a>
      </div>
      <ul className="lt-rows">
        <li>
          <NotificationRow item={latest} markets={markets} now={now} onOpen={(row) => inbox.read(row.id)} />
        </li>
      </ul>
    </section>
  );
}
