import { useState, type ReactNode } from 'react';
import { Fail, Key, Pane, PaneRow, PaneStack, Skel, Switch, Workspace } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/learn.css';
import { cellKind } from './CategoryGrid';
import { centreCopy } from './centre-copy';
import { notifyCopy } from './copy';
import { Elsewhere, NotifyTabs } from './NotificationsDesk';
import { CATEGORY_CHANNELS, CATEGORY_IDS, type CategoryChannel, type CategoryId } from './notify-api';
import { useCategoryPrefs, type CategoryWrite } from './use-category-prefs';

const CATEGORY = {
  security: ['catSecurity', 'coverSecurity'],
  orders: ['catOrders', 'coverOrders'],
  price_alerts: ['catPriceAlerts', 'coverPriceAlerts'],
  promotions: ['catPromotions', 'coverPromotions'],
  news: ['catNews', 'coverNews'],
  status: ['catStatus', 'coverStatus'],
} as const satisfies Record<CategoryId, readonly [string, string]>;
const CHANNEL = { in_app: 'channelInbox', email: 'channelEmail', push: 'channelPush', sms: 'channelSms' } as const satisfies Record<
  CategoryChannel,
  string
>;
const REASON = {
  locked: 'cellFixedOn',
  notConnected: 'cellNotConnected',
  platformOff: 'cellPlatformOff',
} as const;

function Frame({ view, title, lead, children }: { view: 'settings' | 'delivery'; title: string; lead: string; children: ReactNode }) {
  return (
    <div data-testid="if-notify" data-room="notifications" data-system="app" className="app-shell app-scope ln-room nf-room">
      <Workspace testId={`nf-${view}-ws`} label={title} scroll>
        <Pane level={1} title={title} sub={lead} flush>
          <NotifyTabs current={view} />
        </Pane>
        {children}
        <Elsewhere current={view} />
      </Workspace>
    </div>
  );
}

export function DeliveryDesk({ children }: { children: ReactNode }) {
  const centre = centreCopy.useCopy();
  const { t } = notifyCopy.useCopy();
  return (
    <Frame view="delivery" title={centre.t('deliveryTitle')} lead={t('Delivery lead')}>
      <div className="ln-delivery">{children}</div>
    </Frame>
  );
}

export function SettingsDesk({
  status,
  ways,
  telegram,
  onRetry,
}: {
  status: 'loading' | 'failed' | 'ready';
  ways: ReactNode;
  telegram: ReactNode;
  onRetry: () => void;
}) {
  const copy = centreCopy.useCopy();
  const { t } = notifyCopy.useCopy();
  return (
    <Frame view="settings" title={copy.t('prefsTitle')} lead={t('Preferences lead')}>
      <PaneRow cols="minmax(0, 1fr) minmax(0, 1.25fr)">
        <PaneStack>
          <Pane title={copy.t('waysTitle')}>
            <p className="ln-quiet ln-lead">{copy.t('prefsIntro')}</p>
            {status === 'loading' ? (
              <Skel rows={4} label={copy.t('waysTitle')} />
            ) : status === 'failed' ? (
              <Fail
                name={copy.t('loadFailed')}
                action={
                  <Key variant="line" onPress={onRetry}>
                    {copy.t('tryAgain')}
                  </Key>
                }
              />
            ) : (
              <>
                {ways}
                <p className="ln-quiet">{copy.t('urgentNote')}</p>
              </>
            )}
          </Pane>
          <div className="ln-settings-telegram">{telegram}</div>
        </PaneStack>
        <PaneStack>
          <CategoryDesk />
          <QuietDesk />
        </PaneStack>
      </PaneRow>
    </Frame>
  );
}

function CategoryDesk() {
  const copy = centreCopy.useCopy();
  const { load, reload, set } = useCategoryPrefs();
  const [notice, setNotice] = useState<CategoryWrite | null>(null);
  const rows = load.status === 'ready' ? load.rows : [];
  const cell = (category: CategoryId, channel: CategoryChannel) => rows.find((row) => row.category === category && row.channel === channel);
  const columnReason = (channel: CategoryChannel) => {
    const kinds = new Set(CATEGORY_IDS.map((category) => cell(category, channel)).map((row) => (row ? cellKind(row) : 'missing')));
    const [only] = [...kinds];
    return kinds.size === 1 && (only === 'notConnected' || only === 'platformOff') ? only : null;
  };
  const shut = CATEGORY_CHANNELS.map((channel) => ({ channel, reason: columnReason(channel) })).filter(
    (column): column is { channel: CategoryChannel; reason: 'notConnected' | 'platformOff' } => column.reason !== null,
  );
  const shutSet = new Set(shut.map((column) => column.channel));
  return (
    <Pane title={copy.t('catTitle')} flush>
      <p className="ln-quiet ln-lead ln-pad">{copy.t('catIntro')}</p>
      {load.status === 'loading' ? (
        <div className="ln-pad">
          <Skel rows={6} label={copy.t('catTitle')} />
        </div>
      ) : load.status === 'failed' ? (
        <div className="ln-pad">
          <Fail
            name={copy.t('catLoadFailed')}
            action={
              <Key variant="line" onPress={reload}>
                {copy.t('tryAgain')}
              </Key>
            }
          />
        </div>
      ) : (
        <>
          <div data-testid="nf-card" role="region" aria-label={copy.t('catTitle')} tabIndex={0} className="ln-cats">
            <table className="ln-table">
              <thead>
                <tr>
                  <th scope="col">{copy.t('tableTopic')}</th>
                  {CATEGORY_CHANNELS.map((channel) => (
                    <th scope="col" key={channel} data-shut={shutSet.has(channel) || undefined}>
                      {copy.t(CHANNEL[channel])}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {CATEGORY_IDS.map((category) => (
                  <tr key={category}>
                    <th scope="row">
                      <span data-testid="nf-title">{copy.t(CATEGORY[category][0])}</span>
                      <span data-testid="nf-body">{copy.t(CATEGORY[category][1])}</span>
                    </th>
                    {CATEGORY_CHANNELS.map((channel) => {
                      const row = cell(category, channel);
                      if (!row)
                        return (
                          <td key={channel} data-kind="missing">
                            {copy.t('cellUnavailable')}
                          </td>
                        );
                      const kind = cellKind(row);
                      const label = `${copy.t(CATEGORY[category][0])}, ${copy.t(CHANNEL[channel])}`;
                      return (
                        <td key={channel} data-kind={kind}>
                          <Switch
                            label={label}
                            checked={row.enabled}
                            disabled={kind !== 'free'}
                            onChange={(enabled) => void set(category, channel, enabled).then(setNotice)}
                          />
                          {kind === 'free' ? null : (
                            <span data-testid="nf-body" className={kind === 'locked' || !shutSet.has(channel) ? 'ln-cell-why' : 'ln-sr'}>
                              {copy.t(REASON[kind])}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {shut.length > 0 ? (
            <ul className="ln-cat-shut">
              {shut.map(({ channel, reason }) => (
                <li key={channel}>
                  <strong>{copy.t(CHANNEL[channel])}</strong> {copy.t(REASON[reason])}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="ln-quiet ln-pad" role="status">
            {notice === 'saved'
              ? copy.t('saved')
              : notice === 'locked'
                ? copy.t('catLockedWrite')
                : notice === 'failed'
                  ? copy.t('saveFailed')
                  : ''}
          </p>
        </>
      )}
    </Pane>
  );
}

function QuietDesk() {
  const copy = centreCopy.useCopy();
  return (
    <Pane title={copy.t('quietTitle')} id="nf-quiet">
      <div className="ln-quiet-row">
        <span className="ln-row-words">
          <span data-testid="nf-title" className="ln-row-title">
            {copy.t('quietLabel')}
          </span>
          <span data-testid="nf-body" id="nf-quiet-why" className="ln-quiet">
            {copy.t('quietReason')}
          </span>
        </span>
        <Key variant="line" disabled aria-describedby="nf-quiet-why">
          {copy.t('quietValue')}
        </Key>
      </div>
    </Pane>
  );
}
