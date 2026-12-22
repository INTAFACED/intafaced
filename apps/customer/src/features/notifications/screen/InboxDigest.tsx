import { Icon, Skel } from '@intafaced/ui/app';
import { usePreferences } from '../../../shared/preferences';
import { notifyCopy } from './copy';
import { kindIcon } from './kind-icon';
import { describe, linkFor, whenLabel } from './notify-view';
import { useInboxView } from './use-notifications';

export function InboxDigest({ limit }: { limit: number }) {
  const copy = notifyCopy.useCopy();
  const { timeZone } = usePreferences();
  const { inbox, state, markets } = useInboxView({ limit, unreadOnly: true });
  const now = Date.now();
  if (state.status === 'loading') return <Skel rows={3} label={copy.t('Latest unread')} />;
  if (state.status === 'failed') return <p className="ln-digest-note">{copy.t('Couldn’t load your notifications.')}</p>;
  if (state.items.length === 0) return <p className="ln-digest-note">{copy.t('Nothing unread short')}</p>;
  return (
    <ul className="ln-digest" aria-label={copy.t('Latest unread')}>
      {state.items.slice(0, limit).map((item) => {
        const { title, body } = describe(item, markets, copy, timeZone);
        const href = linkFor(item, markets) ?? '/notifications';
        return (
          <li key={item.id}>
            <a href={href} onClick={() => inbox.read(item.id)} data-weight={item.severity}>
              <Icon name={kindIcon(item.kind)} small />
              <span>
                <b>{title}</b>
                {body ? <span className="ln-aside">{body}</span> : null}
              </span>
              <time dateTime={item.createdAt}>{whenLabel(item.createdAt, now, timeZone, copy)}</time>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
