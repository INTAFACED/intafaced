import { useId, useState, type ReactNode } from 'react';
import { Icon, Pane, PaneRow, PaneTabs, SearchBox, Stats, Workspace, type Stat } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/help.css';
import { usePreferences } from '../../shared/preferences';
import { navigate } from '../../app/location';
import { categoryLabel } from './support-category';
import { chatCopy } from './support-chat-copy';
import { deskCopy } from './support-desk-copy';
import {
  customerStatus,
  filterTickets,
  newestFirst,
  showRatePrompt,
  statusCounts,
  STATUS_FILTERS,
  SUPPORT_TICKETS_HREF,
  supportNewHref,
  supportRequestHref,
  ticketReference,
  type StatusFilter,
} from './support-desk';
import { supportRoomCopy as copy } from './support-room-copy';
import type { Ticket } from './support-schemas';
import { whenShort } from './support-when';
import { RequestReference, RequestStatusWord, type MyRequests } from './SupportRequestSide';
import { AppRead } from './agents-room/app-parts';

export type SupportView = 'help' | 'requests' | 'new';
const VIEW_KEY = { help: 'tabHelp', requests: 'tabRequests', new: 'tabNew' } as const;
const VIEW_HREF = { help: '/support', requests: SUPPORT_TICKETS_HREF, new: '/support/new' } as const;
const VIEWS: readonly SupportView[] = ['help', 'requests', 'new'];
const FILTER_KEY = { all: 'filterAll', active: 'filterActive', resolved: 'filterResolved', closed: 'filterClosed' } as const;

export function SupportDeskFrame({ room, side, rail, children }: { room: string; side: ReactNode; rail?: ReactNode; children: ReactNode }) {
  const { t } = copy.useCopy();
  return (
    <div data-system="app" className="app-shell app-scope support-desk" data-room={room}>
      <Workspace side={side} sideLabel={t('side')}>
        {rail ? (
          <PaneRow cols="var(--help-list) minmax(0, 1fr)" fill>
            {rail}
            <div className="help-desk__main">{children}</div>
          </PaneRow>
        ) : (
          children
        )}
      </Workspace>
    </div>
  );
}

export function SupportTabs({ view }: { view: SupportView }) {
  const desk = deskCopy.useCopy();
  return (
    <PaneTabs
      label={desk.t('tabsLabel')}
      value={view}
      onChange={(next) => navigate(VIEW_HREF[next])}
      tabs={VIEWS.map((id) => ({ id, label: desk.t(VIEW_KEY[id]) }))}
    />
  );
}

type Next = 'nextYou' | 'nextTeam' | 'nextTeamNew' | 'nextNone';
export function nextStep(row: Pick<Ticket, 'status' | 'customerStatus' | 'assigneeId'>): Next {
  const shown = customerStatus(row);
  if (shown === 'solved') return 'nextNone';
  if (shown === 'awaiting_reply') return 'nextYou';
  return row.assigneeId === null ? 'nextTeamNew' : 'nextTeam';
}

export function RequestFigures({ rows }: { rows: readonly Ticket[] | null }) {
  const { t } = copy.useCopy();
  const count = (status: 'awaiting_reply' | 'open' | 'solved') =>
    rows === null ? '—' : String(rows.filter((row) => customerStatus(row) === status).length);
  const items: Stat[] = [
    { key: 'all', label: t('figAll'), value: rows === null ? '—' : String(rows.length) },
    { key: 'you', label: t('figYou'), value: count('awaiting_reply') },
    { key: 'team', label: t('figTeam'), value: count('open') },
    { key: 'solved', label: t('figSolved'), value: count('solved') },
  ];
  return (
    <div className="support-figures">
      <Stats items={items} label={t('figures')} />
    </div>
  );
}

export function RequestTable({
  rows,
  ratedIds,
  onOpen,
}: {
  rows: readonly Ticket[];
  ratedIds: ReadonlySet<string> | null;
  onOpen: (id: string) => void;
}) {
  const { t } = copy.useCopy();
  const desk = deskCopy.useCopy();
  const { timeZone } = usePreferences();
  const words = useId();
  const [filter, setFilter] = useState<StatusFilter>('all'),
    [text, setText] = useState('');
  const counts = statusCounts(rows);
  const shown = filterTickets(rows, filter, text);
  return (
    <Pane
      title={desk.t('pageMyRequests')}
      level={1}
      count={desk.t('allRequests', { count: rows.length })}
      sub={desk.t('requestsIntro')}
      flush
      fill
    >
      <div className="support-tools">
        <div role="group" aria-label={desk.t('filterLabel')} className="support-filters">
          {STATUS_FILTERS.map((id) => (
            <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {desk.t(FILTER_KEY[id])} <small aria-hidden="true">{counts[id]}</small>
            </button>
          ))}
        </div>
        <SearchBox label={desk.t('searchRequests')} value={text} onChange={setText} />
      </div>
      <div className="support-table">
        <div className="support-table__head" aria-hidden="true">
          <span>{t('colRequest')}</span>
          <span>{t('colTopic')}</span>
          <span>{t('colStatus')}</span>
          <span>{t('colNext')}</span>
          <span>{t('colActivity')}</span>
          <span>{t('colOpened')}</span>
        </div>
        {shown.length === 0 ? (
          <div className="support-table__none" role="status">
            <strong>{desk.t('noMatchTitle')}</strong>
            <span>{desk.t('noMatchBody')}</span>
          </div>
        ) : (
          <ul aria-label={desk.t('pageMyRequests')}>
            {shown.map((row) => {
              const next = nextStep(row);
              const when = whenShort(row.updatedAt, timeZone);
              return (
                <li key={row.id}>
                  <button
                    type="button"
                    className="support-row"
                    data-testid="support-row"
                    data-next={next}
                    onClick={() => onOpen(row.id)}
                    aria-label={desk.t('openRequest', { subject: row.subject })}
                    aria-describedby={`${words}-${row.id}`}
                  >
                    <span className="support-row__name">
                      <strong lang="und">{row.subject}</strong>
                      <RequestReference id={row.id} />
                    </span>
                    <span className="support-row__quiet">{categoryLabel(row.category)}</span>
                    <span className="support-row__status">
                      <RequestStatusWord row={row} tested />
                    </span>
                    <span className="support-row__next">
                      {next === 'nextYou' && <Icon name="arrow" small />}
                      {ratedIds && showRatePrompt(row.status, true, ratedIds.has(row.id)) ? (
                        <span className="support-rate" data-testid="rate-chip">
                          {desk.t('rateChip')}
                        </span>
                      ) : (
                        t(next)
                      )}
                    </span>
                    <span className="support-row__quiet" lang="zxx">
                      {when}
                    </span>
                    <span className="support-row__quiet" lang="zxx">
                      {whenShort(row.createdAt, timeZone)}
                    </span>
                    <span className="help-sr" id={`${words}-${row.id}`}>
                      {t('rowWords', { next: t(next), when })}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Pane>
  );
}

export function RequestInbox({ mine, current }: { mine: MyRequests; current: string | null }) {
  const { t } = copy.useCopy();
  const desk = deskCopy.useCopy();
  const { timeZone } = usePreferences();
  return (
    <nav className="support-inbox" aria-label={t('inbox')}>
      <div className="support-inbox__head">
        <a href={SUPPORT_TICKETS_HREF}>{t('inbox')}</a>
        <a className="support-inbox__new" href={supportNewHref()}>
          <Icon name="plus" small />
          {desk.t('pageNewRequest')}
        </a>
      </div>
      <AppRead resource={mine.resource} retry={mine.reload} rows={4}>
        {(rows) =>
          rows.length === 0 ? (
            <p className="support-inbox__none">{desk.t('noRequestsTitle')}</p>
          ) : (
            <ul>
              {newestFirst(rows).map((row) => (
                <li key={row.id}>
                  <a
                    className="support-inbox__row"
                    href={supportRequestHref(row.id)}
                    aria-current={row.id === current ? 'page' : undefined}
                    data-next={nextStep(row)}
                  >
                    <span className="support-inbox__top">
                      <strong lang="und">{row.subject}</strong>
                      <small lang="zxx">{whenShort(row.updatedAt, timeZone)}</small>
                    </span>
                    <span className="support-inbox__meta">
                      <RequestStatusWord row={row} />
                      <span lang="zxx">{ticketReference(row.id)}</span>
                      <span>{t(nextStep(row))}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          )
        }
      </AppRead>
    </nav>
  );
}

export function SupportReach() {
  const { t } = copy.useCopy();
  const chat = chatCopy.useCopy();
  return (
    <Pane title={t('reach')}>
      <ul className="support-links">
        <li>
          <a href="/support/chat">
            <Icon name="chat" small />
            {chat.t('openChat')}
          </a>
        </li>
        <li>
          <a href="/help">
            <Icon name="book" small />
            {t('helpCentre')}
          </a>
        </li>
      </ul>
    </Pane>
  );
}
