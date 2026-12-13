import { useState } from 'react';
import { Icon, Key, Panel, PanelLink, Row, StatusWord } from '@intafaced/ui/app';
import { usePreferences } from '../../../shared/preferences';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { centreCopy } from './centre-copy';
import { notifyCopy } from './copy';
import { kindIcon } from './kind-icon';
import { deliveries, type Notification } from './notify-api';
import { describe, whenLabel, type NotifyMarket } from './notify-view';
import { deliveryWords, refusalKey, sortDeliveries } from './prefs';

const SHOWN = 2;
const SHORT = { inapp: 'shortInbox', email: 'shortEmail', push: 'shortPush', sms: 'shortSms' } as const;
const CHANNEL = { inapp: 'channelInbox', email: 'channelEmail', push: 'channelPush', sms: 'channelSms' } as const;

export function RecentDelivery({ items, markets }: { items: readonly Notification[]; markets: ReadonlyMap<string, NotifyMarket> }) {
  const copy = centreCopy.useCopy();
  if (items.length === 0) return null;
  return (
    <Panel title={copy.t('deliveryTitle')}>
      <ul className="app-rows">
        {items.slice(0, SHOWN).map((item) => (
          <DeliveryRow key={item.id} item={item} markets={markets} />
        ))}
      </ul>
    </Panel>
  );
}

function DeliveryRow({ item, markets }: { item: Notification; markets: ReadonlyMap<string, NotifyMarket> }) {
  const copy = centreCopy.useCopy();
  const base = notifyCopy.useCopy();
  const { api } = useSession();
  const { timeZone } = usePreferences();
  const [open, setOpen] = useState(false);
  const { resource, reload } = useResource((signal) => deliveries(api, item.id, signal), `notify-delivery:${item.id}`);
  const { title } = describe(item, markets, base, timeZone);
  const when = whenLabel(item.createdAt, Date.now(), timeZone, base);
  const rows = resource.status === 'ready' ? sortDeliveries(resource.data) : [];
  const reached = rows.filter((row) => row.status === 'accepted').map((row) => copy.t(SHORT[row.channel]));
  const sub =
    resource.status === 'ready'
      ? copy.t('deliverySummary', { ways: reached.length ? reached.join(', ') : copy.t('deliveryWaysNone'), when })
      : when;
  return (
    <li>
      <Row
        lead={<Icon name={kindIcon(item.kind)} small />}
        name={title}
        sub={sub}
        trailing={
          <span className="app-row__end">
            <Key variant="quiet" aria-expanded={open} onPress={() => setOpen(!open)}>
              {copy.t(open ? 'hideDelivery' : 'showDelivery')}
            </Key>
          </span>
        }
      />
      {open && (
        <div aria-live="polite">
          {resource.status === 'loading' ? (
            <p className="app-pline">{copy.t('deliveryLoading')}</p>
          ) : resource.status === 'failed' ? (
            <p className="app-pline">
              {copy.t('deliveryFailedLoad')}{' '}
              <Key variant="quiet" onPress={reload}>
                {copy.t('tryAgain')}
              </Key>
            </p>
          ) : rows.length === 0 ? (
            <p className="app-pline">{copy.t('deliveryNone')}</p>
          ) : (
            <>
              <ul className="app-rows">
                {rows.map((row, index) => (
                  <li key={`${row.channel}-${index}`}>
                    <Row
                      size="one"
                      name={copy.t(CHANNEL[row.channel])}
                      sub={
                        row.status === 'refused' || row.status === 'failed' || row.status === 'abandoned'
                          ? `${copy.t('reasonLabel')}: ${copy.t(refusalKey(row.refusalCode))}`
                          : row.attempts === 1
                            ? copy.t('attemptsOne')
                            : copy.t('attempts', { count: row.attempts })
                      }
                      trailing={
                        <span className="app-row__end">
                          <StatusWord tone={row.status === 'accepted' ? 'done' : row.status === 'pending' ? 'waiting' : 'plain'}>
                            {copy.t(deliveryWords(row))}
                          </StatusWord>
                        </span>
                      }
                    />
                  </li>
                ))}
              </ul>
              <p className="app-pline">
                <PanelLink href="/notifications?view=delivery" plain>
                  {copy.t('deliveryEvery')}
                </PanelLink>
              </p>
            </>
          )}
        </div>
      )}
    </li>
  );
}
