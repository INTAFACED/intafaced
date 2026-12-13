import { Icon, Key, Row } from '@intafaced/ui/app';
import { navigate } from '../../../app/location';
import { usePreferences } from '../../../shared/preferences';
import { notifyCopy } from './copy';
import { TestFigureTag } from './InboxRow';
import type { Notification } from './notify-api';
import { describe, linkFor, type NotifyMarket } from './notify-view';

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
  const href = linkFor(item, markets) ?? fallbackHref;
  const { title, body } = describe(item, markets, copy, timeZone);
  return (
    <Row
      testId="nf-row"
      size="card"
      lead={<Icon name="mail" small />}
      name={
        <>
          <span data-testid="nf-title">{title}</span> <TestFigureTag item={item} />
        </>
      }
      sub={body ? <span data-testid="nf-body">{body}</span> : undefined}
      trailing={
        <Key
          variant="grey"
          href={href}
          onPress={() => {
            if (!item.readAt) onOpen(item);
            navigate(href);
          }}
        >
          {openLabel}
        </Key>
      }
    />
  );
}
