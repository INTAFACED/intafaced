import { useId, useState, type ReactNode } from 'react';
import {
  Icon,
  Key,
  Pairs,
  Pane,
  PaneEmpty,
  PaneRow,
  PaneTabs,
  Press,
  SearchBox,
  Stats,
  TextField,
  Workspace,
  type Stat,
} from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/help.css';
import { NO_FIGURE } from '../../shared/money';
import { usePreferences } from '../../shared/preferences';
import type { Resource } from '../../shared/resource';
import { helpCategoryHref, helpHref, kbArticleText, kbMinutes, useTopics, type Topic } from '../public';
import { navigate } from '../../app/location';
import { betaHidden } from '../../app/feature-registry';
import { categoryLabel } from './support-category';
import { chatCopy } from './support-chat-copy';
import { deskCopy } from './support-desk-copy';
import {
  customerStatus,
  filterTickets,
  newestFirst,
  showRatePrompt,
  SUPPORT_TICKETS_HREF,
  supportNewHref,
  supportRequestHref,
  ticketReference,
  type SupportRoute,
} from './support-desk';
import { supportRoomCopy as copy } from './support-room-copy';
import type { KbArticle, Ticket } from './support-schemas';
import { whenShort } from './support-when';
import { AnsweredPanel, MyRequestsPanel, NoRequestsYet, RequestReference, RequestStatusWord, type MyRequests } from './SupportRequestSide';
import { AppRead } from './agents-room/app-parts';

export type SupportView = 'help' | 'requests' | 'new';
const VIEW_KEY = { help: 'tabHelp', requests: 'tabRequests', new: 'tabNew' } as const;
const VIEW_HREF = { help: '/support', requests: SUPPORT_TICKETS_HREF, new: '/support/new' } as const;
const VIEWS: readonly SupportView[] = ['help', 'requests', 'new'];
const DESK_FILTERS = ['all', 'awaiting_reply', 'open', 'solved'] as const;
type DeskFilter = (typeof DESK_FILTERS)[number];
const FILTER_KEY = { all: 'filterAll', awaiting_reply: 'customerAwaiting', open: 'customerOpen', solved: 'customerSolved' } as const;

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

function SupportTabs({ view }: { view: SupportView }) {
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
function nextStep(row: Pick<Ticket, 'status' | 'customerStatus' | 'assigneeId'>): Next {
  const shown = customerStatus(row);
  if (shown === 'solved') return 'nextNone';
  if (shown === 'awaiting_reply') return 'nextYou';
  return row.assigneeId === null ? 'nextTeamNew' : 'nextTeam';
}

function RequestFigures({ rows }: { rows: readonly Ticket[] | null }) {
  const { t } = copy.useCopy();
  const count = (status: 'awaiting_reply' | 'open' | 'solved') =>
    rows === null ? NO_FIGURE : String(rows.filter((row) => customerStatus(row) === status).length);
  const items: Stat[] = [
    { key: 'all', label: t('figAll'), value: rows === null ? NO_FIGURE : String(rows.length) },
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

function RequestTable({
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
  const [filter, setFilter] = useState<DeskFilter>('all'),
    [text, setText] = useState('');
  const countOf = (id: DeskFilter) => (id === 'all' ? rows.length : rows.filter((row) => customerStatus(row) === id).length);
  const shown = filterTickets(rows, 'all', text).filter((row) => filter === 'all' || customerStatus(row) === filter);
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
          {DESK_FILTERS.map((id) => (
            <Press key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {desk.t(FILTER_KEY[id])} <small aria-hidden="true">{countOf(id)}</small>
            </Press>
          ))}
        </div>
        <SearchBox label={desk.t('searchRequests')} value={text} onChange={setText} />
      </div>
      <div className="support-table">
        <div className="support-table__head" aria-hidden="true">
          <span>{t('colRequest')}</span>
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
                  <Press
                    className="support-row"
                    data-testid="support-row"
                    data-next={next}
                    onClick={() => onOpen(row.id)}
                    aria-label={desk.t('openRequest', { subject: row.subject })}
                    aria-describedby={`${words}-${row.id}`}
                  >
                    <span className="support-row__name">
                      <strong lang="und">{row.subject}</strong>
                      <small>
                        <RequestReference id={row.id} />
                        <span>{categoryLabel(row.category)}</span>
                      </small>
                    </span>
                    <span className="support-row__status">
                      <RequestStatusWord row={row} tested />
                    </span>
                    <span className="support-row__next">
                      {ratedIds && showRatePrompt(row.status, true, ratedIds.has(row.id)) ? (
                        <span className="support-rate" data-testid="rate-chip">
                          <Icon name="star" small />
                          {desk.t('rateChip')}
                        </span>
                      ) : (
                        <>
                          {next === 'nextYou' && <Icon name="arrow" small />}
                          {t(next)}
                        </>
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
                  </Press>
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

export function RequestKnown({ mine, id }: { mine: MyRequests; id: string }) {
  const { t } = copy.useCopy();
  const { timeZone } = usePreferences();
  const row = mine.resource.status === 'ready' ? mine.resource.data.find((one) => one.id === id) : undefined;
  if (!row) return null;
  return (
    <Pane title={t('known')} sub={t('knownSub')}>
      <Pairs
        label={t('known')}
        items={[
          { key: 'ref', label: t('colRequest'), value: <RequestReference id={row.id} /> },
          { key: 'topic', label: t('colTopic'), value: categoryLabel(row.category) },
          { key: 'status', label: t('colStatus'), value: <RequestStatusWord row={row} /> },
          { key: 'next', label: t('colNext'), value: t(nextStep(row)) },
          { key: 'activity', label: t('colActivity'), value: <span lang="zxx">{whenShort(row.updatedAt, timeZone)}</span> },
          { key: 'opened', label: t('colOpened'), value: <span lang="zxx">{whenShort(row.createdAt, timeZone)}</span> },
        ]}
      />
    </Pane>
  );
}

function SupportReach() {
  const { t } = copy.useCopy();
  const chat = chatCopy.useCopy();
  return (
    <Pane title={t('reach')}>
      <ul className="support-links">
        {betaHidden('/support/chat') ? null : (
          <li>
            <a href="/support/chat">
              <Icon name="chat" small />
              {chat.t('openChat')}
            </a>
          </li>
        )}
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

function SupportTips() {
  const desk = deskCopy.useCopy();
  return (
    <Pane title={desk.t('tipsHeading')}>
      <ul className="support-tips">
        <li>{desk.t('tipWhat')}</li>
        <li>{desk.t('tipSee')}</li>
        <li>{desk.t('tipWhen')}</li>
        <li>{desk.t('tipRef')}</li>
      </ul>
    </Pane>
  );
}

export function SupportDeskRoom({
  view,
  at,
  mine,
  ratedIds,
  title,
  help,
  unknown,
  draft,
  notice,
}: {
  view: SupportView;
  at: SupportRoute['view'];
  mine: MyRequests;
  ratedIds: ReadonlySet<string> | null;
  title: string;
  help: ReactNode;
  unknown: ReactNode;
  draft: ReactNode;
  notice: ReactNode;
}) {
  const desk = deskCopy.useCopy();
  const rows = mine.resource.status === 'ready' ? mine.resource.data : null;
  const side =
    view === 'new' ? (
      <>
        <SupportTips />
        <SupportReach />
      </>
    ) : view === 'requests' ? (
      <>
        <AnsweredPanel />
        <SupportReach />
      </>
    ) : (
      <>
        <RequestFigures rows={rows} />
        <MyRequestsPanel mine={mine} />
        <SupportReach />
      </>
    );
  return (
    <SupportDeskFrame room="support" side={side}>
      <SupportTabs view={view} />
      {at === 'requests' && <RequestFigures rows={rows} />}
      {at === 'requests' && (
        <AppRead resource={mine.resource} retry={mine.reload} rows={6}>
          {(list) =>
            list.length === 0 ? (
              <NoRequestsYet />
            ) : (
              <RequestTable rows={list} ratedIds={ratedIds} onOpen={(id) => navigate(supportRequestHref(id))} />
            )
          }
        </AppRead>
      )}
      {at === 'help' && (
        <Pane title={title} level={1} sub={desk.t('helpIntro')} flush fill>
          {help}
        </Pane>
      )}
      {at === 'unknown' && (
        <Pane title={desk.t('pageUnknown')} level={1}>
          {unknown}
        </Pane>
      )}
      {at === 'new' && (
        <Pane title={desk.t('pageNewRequest')} level={1} sub={desk.t('newIntro')}>
          {draft}
        </Pane>
      )}
      {notice}
    </SupportDeskFrame>
  );
}

const ALL_TOPICS = '';

export function SupportAnswers({
  draft,
  onDraft,
  onSearch,
  searched,
  read,
  retry,
  hidden,
  onStartRequest,
}: {
  draft: string;
  onDraft: (words: string) => void;
  onSearch: () => void;
  searched: boolean;
  read: Resource<KbArticle[]>;
  retry: () => void;
  hidden: ReadonlySet<string>;
  onStartRequest: () => void;
}) {
  const { t } = copy.useCopy();
  const desk = deskCopy.useCopy();
  const library = useTopics();
  const shelf: readonly Topic[] | null = library.resource.status === 'ready' ? library.resource.data.categories : null;
  const [picked, setPicked] = useState<string>(ALL_TOPICS);
  const chat = chatCopy.useCopy();
  const start = (
    <Key variant="grey" onClick={onStartRequest}>
      {desk.t('startRequestFromHelp')}
    </Key>
  );
  return (
    <div className="support-answers">
      <form
        className="support-answers__find"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          setPicked(ALL_TOPICS);
          onSearch();
        }}
      >
        <TextField
          label={desk.t('searchHelp')}
          hideLabel
          placeholder={desk.t('searchHelp')}
          value={draft}
          onChange={(event) => onDraft(event.target.value)}
          maxLength={200}
        />
        <Key variant="grey" type="submit">
          {desk.t('search')}
        </Key>
      </form>
      <AppRead resource={read} retry={retry} rows={6}>
        {(rows) => {
          const visible = rows.filter((row) => row.published !== false && !hidden.has(row.id));
          if (visible.length === 0)
            return (
              <PaneEmpty action={start}>
                <strong>{desk.t(searched ? 'noArticlesTitle' : 'noPublishedTitle')}</strong>{' '}
                {desk.t(searched ? 'noArticlesBody' : 'noPublishedBody')}
              </PaneEmpty>
            );
          const topicOf = (row: KbArticle) =>
            shelf?.find((topic) => topic.sections.some((section) => section.id === row.sectionId)) ?? null;
          const filters = shelf
            ? shelf.map((topic) => ({
                id: topic.id,
                name: topic.name,
                count: visible.filter((row) => topicOf(row)?.id === topic.id).length,
              }))
            : [];
          const shown = picked === ALL_TOPICS ? visible : visible.filter((row) => topicOf(row)?.id === picked);
          if (!searched)
            return (
              <>
                <table className="app-helptable support-reach" aria-label={desk.t('reachHeading')} data-testid="support-reach">
                  <caption className="support-cap">{desk.t('reachHeading')}</caption>
                  <thead>
                    <tr>
                      <th scope="col">{desk.t('reachColWay')}</th>
                      <th scope="col">{desk.t('reachColWhat')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(
                      [
                        [supportNewHref(), 'plus', desk.t('pageNewRequest'), desk.t('reachNewHow')],
                        [SUPPORT_TICKETS_HREF, 'chat', desk.t('tabRequests'), desk.t('reachMineHow')],
                        ['/support/chat', 'chat', chat.t('openChat'), desk.t('reachChatHow')],
                      ] as const
                    )
                      .filter(([href]) => !betaHidden(href))
                      .map(([href, icon, name, how]) => (
                        <tr key={href}>
                          <td>
                            <a className="app-helptable__name" href={href}>
                              <Icon name={icon} small />
                              <span>{name}</span>
                            </a>
                          </td>
                          <td>{how}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
                <table className="app-helptable support-reach" aria-label={desk.t('topicsHeading')} data-testid="support-topics">
                  <caption className="support-cap">
                    {desk.t('topicsHeading')}
                    <a href="/help">
                      {desk.t('topicsAll', { count: visible.length })}
                      <Icon name="chev" small />
                    </a>
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">{t('colTopic')}</th>
                      <th scope="col" className="app-helptable__end">
                        {desk.t('topicsColAnswers')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filters
                      .filter((topic) => topic.count > 0)
                      .map((topic) => (
                        <tr key={topic.id}>
                          <td>
                            <a className="app-helptable__name" href={helpCategoryHref(topic.id)}>
                              <Icon name="book" small />
                              <span lang="en">{topic.name}</span>
                            </a>
                          </td>
                          <td className="app-helptable__end">{topic.count}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </>
            );
          return (
            <>
              <div className="support-tools">
                <div className="support-filters" role="group" aria-label={desk.t('categoriesLabel')}>
                  <Press aria-pressed={picked === ALL_TOPICS} onClick={() => setPicked(ALL_TOPICS)}>
                    {desk.t('categoryAll')} <small aria-hidden="true">{visible.length}</small>
                  </Press>
                  {filters
                    .filter((topic) => topic.count > 0)
                    .map((topic) => (
                      <Press key={topic.id} aria-pressed={picked === topic.id} onClick={() => setPicked(topic.id)}>
                        <span lang="en">{topic.name}</span> <small aria-hidden="true">{topic.count}</small>
                      </Press>
                    ))}
                </div>
                <p className="support-answers__count" role="status">
                  {shown.length === 1 ? desk.t('articleCountOne') : desk.t('articleCount', { count: shown.length })}
                </p>
              </div>
              <table className="app-helptable" aria-label={desk.t('tabHelp')} data-testid="support-articles">
                <thead>
                  <tr>
                    <th scope="col">{t('colAnswer')}</th>
                    <th scope="col" data-col="topic">
                      {t('colTopic')}
                    </th>
                    <th scope="col" className="app-helptable__end" data-col="read">
                      {t('colRead')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((row) => {
                    const text = kbArticleText(row);
                    const topic = topicOf(row);
                    return (
                      <tr key={row.id}>
                        <td>
                          <a className="app-helptable__name" href={helpHref(row.id, row.version)}>
                            <Icon name="book" small />
                            <span lang={text.titleLanguage ?? 'und'}>{text.title ?? t('untitled')}</span>
                          </a>
                        </td>
                        <td data-col="topic">{topic ? <span lang="en">{topic.name}</span> : shelf ? t('noTopic') : NO_FIGURE}</td>
                        <td className="app-helptable__end">{t('minutes', { count: String(kbMinutes(text.body ?? '')) })}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <div className="support-answers__foot">{start}</div>
            </>
          );
        }}
      </AppRead>
    </div>
  );
}
