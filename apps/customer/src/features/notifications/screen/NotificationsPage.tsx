import { useState } from 'react';
import { ChipGroup, Col, Fail, Key, Note, Panel, Seg, Skel } from '@intafaced/ui/app';
import { tabKeys } from '../../../shared/tab-keys';
import { notifyCopy } from './copy';
import { centreCopy } from './centre-copy';
import { InboxFailure, InboxRow } from './InboxRow';
import { CATEGORIES, categoryOf, type Category } from './prefs';
import { useInboxPolicy, useInboxView, type InboxState } from './use-notifications';

type Tab = 'all' | 'unread';
const TABS: readonly Tab[] = ['all', 'unread'];
type Topic = 'all' | Category;
const TOPIC = {
  all: 'topicAll',
  trading: 'topicTrading',
  p2p: 'topicP2p',
  account: 'topicAccount',
  money: 'topicMoney',
  token: 'topicToken',
  agents: 'topicAgents',
} as const satisfies Record<Topic, string>;

export default function NotificationsPage() {
  const copy = notifyCopy.useCopy();
  const [tab, setTab] = useState<Tab>('all');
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
  const centre = centreCopy.useCopy();
  const [topic, setTopic] = useState<Topic>('all');
  const now = Date.now();
  const present = new Set(state.status === 'ready' ? state.items.map((item) => categoryOf(item.kind)) : []);
  const shown = state.status === 'ready' ? state.items.filter((item) => topic === 'all' || categoryOf(item.kind) === topic) : [];
  const anyUnread = state.status === 'ready' && state.items.some((item) => !item.readAt);
  return (
    <Col span={12} stack="col">
      <Panel
        title={copy.t('Inbox')}
        action={
          <Key
            variant="quiet"
            aria-disabled={!anyUnread || undefined}
            onClick={() => {
              if (anyUnread) void inbox.readAll();
            }}
          >
            {copy.t('Mark all as read')}
          </Key>
        }
        tools={
          <Seg
            inPage
            label={copy.t('Notification filters')}
            chosen={tab}
            onChoose={setTab}
            onKeyDown={tabKeys(TABS, tab, setTab)}
            options={TABS.map((id) => ({ id, label: copy.t(id === 'unread' ? 'Unread' : 'All') }))}
          />
        }
      >
        {state.status === 'ready' && state.items.length > 0 ? (
          <div className="app-panel__tools">
            <ChipGroup
              scroll
              label={centre.t('topicsLabel')}
              chosen={topic}
              onChoose={setTopic}
              options={(['all', ...CATEGORIES] as const)
                .filter((id) => id === 'all' || id === topic || present.has(id))
                .map((id) => ({ id, label: centre.t(TOPIC[id]) }))}
            />
          </div>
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
          ) : shown.length === 0 ? (
            <Note center disc="filter" name={centre.t('topicEmpty')} sub={state.nextCursor ? centre.t('topicEmptyMore') : undefined} />
          ) : (
            <ul className="app-rows">
              {shown.map((item) => (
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
          </div>
        ) : null}
      </Panel>
      {inbox.actionFailed ? <Fail name={copy.t('Couldn’t update your notifications.')} /> : null}
    </Col>
  );
}
