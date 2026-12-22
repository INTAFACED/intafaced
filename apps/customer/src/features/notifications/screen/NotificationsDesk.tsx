import { useState, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ChipGroup, Icon, Key, Note, Pairs, Pane, PaneTabs, Press, Seg, Skel, Stats, Workspace } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/learn.css';
import { NO_FIGURE } from '../../../shared/money';
import { usePreferences } from '../../../shared/preferences';
import { useResource } from '../../../shared/resource';
import { tabKeys } from '../../../shared/tab-keys';
import { dayHeading, dayIn, stamp } from '../../../shared/time';
import { useSession } from '../../session';
import { alertsCopy } from './alerts-copy';
import { centreCopy } from './centre-copy';
import { notifyCopy } from './copy';
import { AddressSheet, CategoryPanel, useAllowDevice, WaysPanel, type AddressChannel } from './DrawnPrefs';
import { InboxFailure } from './InboxRow';
import { kindIcon } from './kind-icon';
import { deliveries, type Notification } from './notify-api';
import { describe, linkFor, whenLabel, type NotifyMarket } from './notify-view';
import { deliveryWords, refusalKey, sortDeliveries } from './prefs';
import { useCentre } from './use-centre';
import { useInboxPolicy, useInboxView, useUnreadCount, type InboxState } from './use-notifications';
import type { NotifyView } from './NotifyNav';

type Tab = 'all' | 'unread';
const TABS: readonly Tab[] = ['all', 'unread'];
export type Area = 'trading' | 'alerts' | 'money' | 'security' | 'support' | 'account';
const AREAS: readonly Area[] = ['trading', 'alerts', 'money', 'security', 'support', 'account'];
const AREA_WORD = {
  trading: 'Area trading',
  alerts: 'Area alerts',
  money: 'Area money',
  security: 'Area security',
  support: 'Area support',
  account: 'Area account',
} as const;
const WEIGHT = { critical: 'Weight critical', action: 'Weight action', info: 'Weight info' } as const;
const CHANNEL = { inapp: 'channelInbox', email: 'channelEmail', push: 'channelPush', sms: 'channelSms' } as const;
const DAY_MS = 86_400_000;

const MONEY_KINDS = ['trade.venue.deposit', 'trade.venue.withdrawal', 'pay.', 'bank.', 'wallet.'];

function areaOf(kind: string): Area {
  if (MONEY_KINDS.some((start) => kind.startsWith(start))) return 'money';
  if (kind.startsWith('alert.')) return 'alerts';
  if (kind.startsWith('trade.')) return 'trading';
  if (kind.startsWith('identity.security.')) return 'security';
  if (kind.startsWith('support.')) return 'support';
  return 'account';
}

const VIEWS: readonly { id: NotifyView; href: string }[] = [
  { id: 'inbox', href: '/notifications' },
  { id: 'alerts', href: '/notifications?view=alerts' },
  { id: 'settings', href: '/notifications?view=settings' },
  { id: 'delivery', href: '/notifications?view=delivery' },
];

export function NotifyTabs({ current, tools }: { current: NotifyView; tools?: ReactNode }) {
  const centre = centreCopy.useCopy();
  const alerts = alertsCopy.useCopy();
  const label = {
    inbox: centre.t('navInbox'),
    alerts: alerts.t('navAlerts'),
    settings: centre.t('navPreferences'),
    delivery: centre.t('navDelivery'),
  };
  return (
    <PaneTabs
      label={centre.t('navLabel')}
      value={current}
      tabs={VIEWS.map((view) => ({ id: view.id, href: view.href, label: label[view.id] }))}
      tools={tools}
    />
  );
}

const ELSEWHERE = {
  inbox: 'Elsewhere inbox',
  alerts: 'Elsewhere alerts',
  settings: 'Elsewhere settings',
  delivery: 'Elsewhere delivery',
} as const;

export function Elsewhere({ current }: { current: NotifyView }) {
  const centre = centreCopy.useCopy();
  const alerts = alertsCopy.useCopy();
  const { t } = notifyCopy.useCopy();
  const name = {
    inbox: centre.t('navInbox'),
    alerts: alerts.t('navAlerts'),
    settings: centre.t('navPreferences'),
    delivery: centre.t('navDelivery'),
  };
  return (
    <Pane title={t('Elsewhere title')} flush>
      <ul className="ln-elsewhere">
        {VIEWS.filter((view) => view.id !== current).map((view) => (
          <li key={view.id}>
            <a href={view.href}>
              <span className="ln-row-title">{name[view.id]}</span>
              <span className="ln-quiet">{t(ELSEWHERE[view.id])}</span>
            </a>
          </li>
        ))}
      </ul>
    </Pane>
  );
}

function stepRows(event: KeyboardEvent<HTMLElement>) {
  const { key, target, currentTarget } = event;
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !(target instanceof HTMLElement)) return;
  if (!target.matches('[data-testid="nf-row"]') || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
  const rows = Array.from(currentTarget.querySelectorAll<HTMLElement>('[data-testid="nf-row"]'));
  const at = rows.indexOf(target);
  const next = key === 'Home' ? 0 : key === 'End' ? rows.length - 1 : at + (key === 'ArrowUp' ? -1 : 1);
  event.preventDefault();
  rows[Math.max(0, Math.min(rows.length - 1, next))]?.focus();
}

export default function NotificationsDesk() {
  const copy = notifyCopy.useCopy();
  const { t } = copy;
  const { timeZone } = usePreferences();
  const [tab, setTab] = useState<Tab>('all');
  const [area, setArea] = useState<Area | 'every'>('every');
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [address, setAddress] = useState<{ channel: AddressChannel; step: 'address' | 'code' } | null>(null);
  const centre = useCentre();
  const allow = useAllowDevice(centre.reload);
  const unread = useUnreadCount();
  const policy = useInboxPolicy();
  const pageSize = policy.status === 'ready' ? policy.data.pageSize : null;
  const view = useInboxView({ limit: pageSize ?? 1, unreadOnly: tab === 'unread', enabled: pageSize !== null });
  const { inbox, markets } = view;
  const state: InboxState =
    policy.status === 'ready'
      ? view.state
      : policy.status === 'refused'
        ? { status: 'failed', failure: { ok: false, reason: 'forbidden', code: policy.code, message: policy.code } }
        : policy.status === 'error'
          ? { status: 'failed', failure: { ok: false, reason: 'unreachable', message: 'inbox settings unreadable' } }
          : { status: 'loading' };
  const retry = policy.status === 'error' ? policy.retry : inbox.reload;
  const now = Date.now();
  const items = state.status === 'ready' ? state.items : [];
  const shown = items.filter((item) => area === 'every' || areaOf(item.kind) === area);
  const anyUnread = items.some((item) => !item.readAt);
  const chosen = items.find((item) => item.id === chosenId) ?? shown.find((item) => !item.readAt) ?? shown[0] ?? null;
  const today = dayIn(now, timeZone);
  const days: { day: string; rows: Notification[] }[] = [];
  for (const item of shown) {
    const day = dayIn(item.createdAt, timeZone);
    const last = days.at(-1);
    if (last && last.day === day) last.rows.push(item);
    else days.push({ day, rows: [item] });
  }
  const dayLabel = (day: string, sample: string) =>
    day === today ? t('Today') : day === dayIn(now - DAY_MS, timeZone) ? t('Yesterday') : dayHeading(sample, timeZone, now);
  const ready = state.status === 'ready';
  const counted = (value: number) => (ready ? value : NO_FIGURE);
  const urgent = items.filter((item) => !item.readAt && item.severity !== 'info').length;
  const areaCount = (id: Area) => items.filter((item) => areaOf(item.kind) === id).length;
  const choose = (event: FocusEvent<HTMLElement>) => {
    const id = (event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-nf-id]') : null)?.dataset.nfId;
    if (id) setChosenId(id);
  };
  return (
    <div data-testid="if-notify" data-room="notifications" data-system="app" className="app-shell app-scope ln-room">
      <Workspace
        testId="nf-desk"
        label={t('Notifications')}
        sideLabel={t('Chosen notification')}
        side={
          <>
            {chosen ? (
              <Chosen item={chosen} markets={markets} now={now} onRead={(id) => inbox.read(id)} />
            ) : (
              <NoneChosen loading={state.status === 'loading'} />
            )}
            <div className="ln-prefs">
              <WaysPanel centre={centre} allow={allow} onAddress={(channel, step) => setAddress({ channel, step })} />
              <CategoryPanel centre={centre} />
            </div>
          </>
        }
      >
        <Pane
          level={1}
          title={t('Notifications')}
          sub={t('Page words')}
          tools={
            <Key
              variant="quiet"
              aria-disabled={!anyUnread || undefined}
              onClick={() => {
                if (anyUnread) void inbox.readAll();
              }}
            >
              {t('Mark all as read')}
            </Key>
          }
        >
          <Stats
            label={t('Inbox figures')}
            items={[
              { key: 'unread', label: t('Unread'), value: unread ?? NO_FIGURE, sub: unread === null ? t('Count unknown') : undefined },
              { key: 'urgent', label: t('Needs action'), value: counted(urgent), sub: t('Needs action sub') },
              { key: 'today', label: t('Today'), value: counted(items.filter((item) => dayIn(item.createdAt, timeZone) === today).length) },
              {
                key: 'week',
                label: t('Last 7 days'),
                value: counted(items.filter((item) => now - Date.parse(item.createdAt) < 7 * DAY_MS).length),
              },
              {
                key: 'shown',
                label: t('Listed'),
                value: counted(items.length),
                sub: state.status === 'ready' && state.nextCursor ? t('More to load') : t('Everything loaded'),
              },
            ]}
          />
        </Pane>
        <NotifyTabs current="inbox" />
        <div className="ln-inbox-filters">
          <Seg
            inPage
            label={t('Notification filters')}
            chosen={tab}
            onChoose={setTab}
            onKeyDown={tabKeys(TABS, tab, setTab)}
            options={TABS.map((id) => ({
              id,
              label:
                id === 'unread' ? (
                  <>
                    {t('Unread')}
                    {unread ? <span aria-hidden="true">{t(' · {count}', { count: unread })}</span> : null}
                  </>
                ) : (
                  t('All')
                ),
            }))}
          />
          <ChipGroup
            label={t('Filter by area')}
            chosen={area}
            onChoose={setArea}
            options={[
              { id: 'every' as const, label: t('Every area'), count: counted(items.length) },
              ...AREAS.map((id) => ({ id, label: t(AREA_WORD[id]), count: counted(areaCount(id)) })),
            ]}
          />
        </div>
        <div
          className="ln-inbox"
          data-testid="nf-card"
          role="region"
          aria-label={t('Notification list')}
          aria-busy={state.status === 'loading' || undefined}
          onKeyDown={stepRows}
          onFocus={choose}
        >
          {policy.status === 'ready' && pageSize === null ? (
            <Note center disc="bell" name={t('Inbox not set up title')} sub={t('Inbox not set up body')} />
          ) : state.status === 'loading' ? (
            <div role="status" data-kind="loading">
              <Skel rows={5} label={t('Notification list')} />
            </div>
          ) : state.status === 'failed' ? (
            <InboxFailure state={state} onRetry={retry} />
          ) : shown.length === 0 ? (
            <Note
              center
              disc="check"
              name={t("You're all caught up.")}
              sub={t(tab === 'unread' ? 'Nothing unread body' : area === 'every' ? 'Caught up body' : 'Nothing in area')}
            />
          ) : (
            days.map(({ day, rows }) => (
              <section key={day} className="ln-day" aria-labelledby={`nf-day-${day}`}>
                <h2 className="ln-dayhead" id={`nf-day-${day}`}>
                  {dayLabel(day, rows[0]?.createdAt ?? '')}
                  <span className="ln-aside">{rows.length}</span>
                </h2>
                <ul>
                  {rows.map((item) => (
                    <li key={item.id} data-chosen={item.id === chosen?.id || undefined}>
                      <DeskRow item={item} markets={markets} now={now} onOpen={(row) => inbox.read(row.id)} onChoose={setChosenId} />
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
          {state.status === 'ready' && state.nextCursor ? (
            <div className="ln-more-rows">
              <Key
                variant="quiet"
                aria-busy={inbox.loadingMore || undefined}
                aria-disabled={inbox.loadingMore || undefined}
                onClick={() => {
                  if (!inbox.loadingMore) inbox.loadMore();
                }}
              >
                {t('Load more')}
              </Key>
              <span className="ws-sub">{t('{count} shown', { count: state.items.length })}</span>
            </div>
          ) : null}
        </div>
        {inbox.actionFailed ? (
          <p role="alert" className="ln-fail">
            {t('Couldn’t update your notifications.')}
          </p>
        ) : null}
        {state.status === 'failed' || (state.status === 'ready' && shown.length < 6) ? <Elsewhere current="inbox" /> : null}
      </Workspace>
      {address ? (
        <AddressSheet first={address.channel} step={address.step} onClose={() => setAddress(null)} onChanged={centre.reload} />
      ) : null}
    </div>
  );
}

function DeskRow({
  item,
  markets,
  now,
  onOpen,
  onChoose,
}: {
  item: Notification;
  markets: ReadonlyMap<string, NotifyMarket>;
  now: number;
  onOpen: (item: Notification) => void;
  onChoose: (id: string) => void;
}) {
  const copy = notifyCopy.useCopy();
  const { timeZone } = usePreferences();
  const { title, body } = describe(item, markets, copy, timeZone);
  const href = linkFor(item, markets);
  const unread = !item.readAt;
  const inside = (
    <>
      <span className="ln-row-mark">
        {unread ? <span data-testid="nf-dot" className="ln-unread" role="img" aria-label={copy.t('Unread')} /> : null}
      </span>
      <span className="ln-row-icon" aria-hidden="true">
        <Icon name={kindIcon(item.kind)} small />
      </span>
      <span className="ln-row-words">
        <span data-testid="nf-title" className="ln-row-title">
          {title}
        </span>
        {body ? (
          <span data-testid="nf-body" className="ln-row-body">
            {body}
          </span>
        ) : null}
      </span>
      {item.severity === 'info' ? null : (
        <span className="ln-weight" data-weight={item.severity}>
          {copy.t(WEIGHT[item.severity])}
        </span>
      )}
      <span className="ln-row-area">{copy.t(AREA_WORD[areaOf(item.kind)])}</span>
      <time className="ln-row-time" dateTime={item.createdAt}>
        {whenLabel(item.createdAt, now, timeZone, copy)}
      </time>
    </>
  );
  const shared = {
    'data-testid': 'nf-row',
    'data-unread': unread || undefined,
    'data-nf-id': item.id,
    className: 'ln-row',
    onMouseEnter: () => onChoose(item.id),
  };
  return href ? (
    <a
      {...shared}
      href={href}
      onClick={() => {
        if (unread) onOpen(item);
      }}
    >
      {inside}
    </a>
  ) : (
    <Press
      {...shared}
      onClick={() => {
        onChoose(item.id);
        if (unread) onOpen(item);
      }}
    >
      {inside}
    </Press>
  );
}

function NoneChosen({ loading }: { loading: boolean }) {
  const { t } = notifyCopy.useCopy();
  return (
    <Pane title={t('Chosen notification')}>
      {loading ? <Skel rows={4} label={t('Chosen notification')} /> : <p className="ws-sub">{t('Nothing chosen')}</p>}
    </Pane>
  );
}

function Chosen({
  item,
  markets,
  now,
  onRead,
}: {
  item: Notification;
  markets: ReadonlyMap<string, NotifyMarket>;
  now: number;
  onRead: (id: string) => void;
}) {
  const copy = notifyCopy.useCopy();
  const centre = centreCopy.useCopy();
  const { t } = copy;
  const { api } = useSession();
  const { timeZone } = usePreferences();
  const { title, body } = describe(item, markets, copy, timeZone);
  const href = linkFor(item, markets);
  const { resource, reload } = useResource((signal) => deliveries(api, item.id, signal), `notify-delivery:${item.id}`);
  const rows = resource.status === 'ready' ? sortDeliveries(resource.data) : [];
  return (
    <Pane
      title={t('Chosen notification')}
      tools={
        <span className="ln-weight" data-weight={item.severity}>
          {t(WEIGHT[item.severity])}
        </span>
      }
      testId="nf-chosen"
    >
      <div className="ln-chosen" aria-live="polite">
        <p className="ln-chosen-title">
          <Icon name={kindIcon(item.kind)} small />
          <strong>{title}</strong>
        </p>
        {body ? <p className="ln-chosen-body">{body}</p> : null}
        <Pairs
          label={t('About this notification')}
          items={[
            { key: 'area', label: t('Area'), value: t(AREA_WORD[areaOf(item.kind)]) },
            { key: 'when', label: t('Received'), value: stamp(item.createdAt, timeZone, now, true) },
            {
              key: 'state',
              label: t('State'),
              value: item.readAt ? t('Read at', { when: stamp(item.readAt, timeZone, now) }) : t('Unread'),
            },
          ]}
        />
        <div className="ln-actions">
          {href ? (
            <Key
              variant="lime"
              href={href}
              onPress={() => {
                if (!item.readAt) onRead(item.id);
              }}
            >
              {t('Open where it happened')}
            </Key>
          ) : null}
          {!item.readAt ? (
            <Key variant="grey" onPress={() => onRead(item.id)}>
              {t('Mark as read')}
            </Key>
          ) : null}
        </div>
        <h3 className="ln-subhead">{centre.t('deliveryTitle')}</h3>
        {resource.status === 'loading' ? (
          <p className="ws-sub">{centre.t('deliveryLoading')}</p>
        ) : resource.status === 'failed' ? (
          <p className="ws-sub">
            {centre.t('deliveryFailedLoad')}{' '}
            <Key variant="quiet" onPress={reload}>
              {centre.t('tryAgain')}
            </Key>
          </p>
        ) : rows.length === 0 ? (
          <p className="ws-sub">{centre.t('deliveryNone')}</p>
        ) : (
          <table className="ln-table">
            <thead>
              <tr>
                <th scope="col">{t('Channel')}</th>
                <th scope="col">{t('Outcome')}</th>
                <th scope="col">{t('Tries')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={`${row.channel}-${index}`}>
                  <th scope="row">{centre.t(CHANNEL[row.channel])}</th>
                  <td>
                    {centre.t(deliveryWords(row))}
                    {row.status === 'refused' || row.status === 'failed' || row.status === 'abandoned' ? (
                      <span className="ln-aside"> · {centre.t(refusalKey(row.refusalCode))}</span>
                    ) : null}
                  </td>
                  <td className="app-num">{row.attempts}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Pane>
  );
}
