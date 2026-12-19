import { useState } from 'react';
import { Col, Fail, Key, Note, Panel, PFoot, PageHead, Seg, Skel, OnlyOn } from '@intafaced/ui/app';
import { tabKeys } from '../../../shared/tab-keys';
import { notifyCopy } from './copy';
import { AddressSheet, AllowDevice, CategoryPanel, offersAllow, useAllowDevice, WaysPanel, type AddressChannel } from './DrawnPrefs';
import { InboxFailure, InboxRow } from './InboxRow';
import { RecentDelivery } from './RecentDelivery';
import { useCentre } from './use-centre';
import { useInboxPolicy, useInboxView, useUnreadCount, type InboxState } from './use-notifications';

type Tab = 'all' | 'unread';
const TABS: readonly Tab[] = ['all', 'unread'];
type Pane = 'inbox' | 'preferences';
const PANES: readonly Pane[] = ['inbox', 'preferences'];

const firstPane = (): Pane => (typeof location !== 'undefined' && location.hash === '#preferences' ? 'preferences' : 'inbox');

export default function NotificationsPage() {
  const copy = notifyCopy.useCopy();
  const [tab, setTab] = useState<Tab>('all');
  const [pane, setPane] = useState<Pane>(firstPane);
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
  const anyUnread = state.status === 'ready' && state.items.some((item) => !item.readAt);
  const unreadWords = unread ? copy.t('{count} unread', { count: unread }) : undefined;
  return (
    <>
      <PageHead title={copy.t('Notifications')} words={copy.t('Page words')} aside={unreadWords} />
      <Col span={12} on="phone">
        <Seg
          inPage
          label={copy.t('Notifications sections')}
          chosen={pane}
          onChoose={setPane}
          onKeyDown={tabKeys(PANES, pane, setPane)}
          options={PANES.map((id) => ({ id, label: copy.t(id === 'inbox' ? 'Inbox' : 'Preferences') }))}
        />
      </Col>
      <Col span={8} stack="col" on={pane === 'preferences' ? 'desktop' : undefined}>
        <Panel
          title={copy.t('Inbox')}
          action={
            <>
              {unreadWords ? <span className="app-panel__count">{unreadWords}</span> : null}
              <Key
                variant="quiet"
                aria-disabled={!anyUnread || undefined}
                onClick={() => {
                  if (anyUnread) void inbox.readAll();
                }}
              >
                {copy.t('Mark all as read')}
              </Key>
            </>
          }
          tools={
            <Seg
              inPage
              label={copy.t('Notification filters')}
              chosen={tab}
              onChoose={setTab}
              onKeyDown={tabKeys(TABS, tab, setTab)}
              options={TABS.map((id) => ({
                id,
                label:
                  id === 'unread' ? (
                    <>
                      {copy.t('Unread')}
                      {unread ? <span aria-hidden="true">{copy.t(' · {count}', { count: unread })}</span> : null}
                    </>
                  ) : (
                    copy.t('All')
                  ),
              }))}
            />
          }
        >
          {offersAllow(allow) && state.status === 'ready' && state.items.length > 0 ? (
            <OnlyOn on="phone">
              <div>
                <PFoot bare>
                  <AllowDevice allow={allow} />
                </PFoot>
              </div>
            </OnlyOn>
          ) : null}
          <div
            data-testid="nf-card"
            role="region"
            aria-label={copy.t('Notification list')}
            aria-busy={state.status === 'loading' || undefined}
          >
            {policy.status === 'ready' && pageSize === null ? (
              <Note center disc="bell" name={copy.t('Inbox not set up title')} sub={copy.t('Inbox not set up body')} />
            ) : state.status === 'loading' ? (
              <div role="status" data-kind="loading">
                <Skel rows={5} label={copy.t('Notification list')} />
              </div>
            ) : state.status === 'failed' ? (
              <InboxFailure state={state} onRetry={retry} />
            ) : state.items.length === 0 ? (
              <Note
                center
                disc="check"
                name={copy.t("You're all caught up.")}
                sub={copy.t(tab === 'unread' ? 'Nothing unread body' : 'Caught up body')}
              />
            ) : (
              <ul className="app-rows">
                {state.items.map((item) => (
                  <li key={item.id}>
                    <InboxRow item={item} markets={markets} now={now} onOpen={(row) => inbox.read(row.id)} />
                  </li>
                ))}
              </ul>
            )}
          </div>
          {state.status === 'ready' && state.nextCursor ? (
            <div className="app-pfoot">
              <Key
                variant="quiet"
                aria-busy={inbox.loadingMore || undefined}
                aria-disabled={inbox.loadingMore || undefined}
                onClick={() => {
                  if (!inbox.loadingMore) inbox.loadMore();
                }}
              >
                {copy.t('Load more')}
              </Key>
              <span className="app-label app-t2">{copy.t('{count} shown', { count: state.items.length })}</span>
            </div>
          ) : null}
        </Panel>
        {inbox.actionFailed ? <Fail name={copy.t('Couldn’t update your notifications.')} /> : null}
        {state.status === 'ready' && tab === 'all' ? <RecentDelivery items={state.items} markets={markets} /> : null}
      </Col>
      <Col span={4} stack="col" on={pane === 'inbox' ? 'desktop' : undefined}>
        <WaysPanel centre={centre} allow={allow} onAddress={(channel, step) => setAddress({ channel, step })} />
        <CategoryPanel centre={centre} />
      </Col>
      {address ? (
        <AddressSheet first={address.channel} step={address.step} onClose={() => setAddress(null)} onChanged={centre.reload} />
      ) : null}
    </>
  );
}
