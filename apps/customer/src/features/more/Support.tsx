import { useRef, useState, type ReactNode } from 'react';
import { Key, Pane, useAppProduct } from '@intafaced/ui/app';
import { Button, Segmented, Tag } from '@intafaced/ui/lit';
import { FlowTemplate, ReadingTemplate, RecordListTemplate, TextField } from '@intafaced/ui/lit/templates';
import { usePreferences } from '../../shared/preferences';
import { useResource } from '../../shared/resource';
import { stamp } from '../../shared/time';
import { useApi, useSession } from '../session';
import { t as copyText } from './copy';
import { categoryLabel, topicFromAddress } from './support-category';
import { KitDetails, useKitAction, type KitAction } from './volt-action';
import { EmptyNote, KitRead } from './volt-parts';
import { SupportHelpArticles } from './SupportHelpArticles';
import { chatCopy } from './support-chat-copy';
import { NoRequests, RequestNotFound, SupportRequest } from './SupportRequest';
import { navigate } from '../../app/location';
import { deskCopy } from './support-desk-copy';
import {
  STATUS_FILTERS,
  filterTickets,
  canFollowUp,
  customerStatus,
  followUpDraft,
  showRatePrompt,
  SUPPORT_TICKETS_HREF,
  supportFollowUpHref,
  supportRequestHref,
  supportRoute,
  type SupportRoute,
  statusCounts,
  ticketReference,
  type StatusFilter,
} from './support-desk';
import { readRatedTicketIds } from './support-calls';
import { CATEGORY_VALUES, type Ticket } from './support-schemas';
import type { SupportField, SupportFieldValue } from '@intafaced/contracts/support-forms';
import { SUPPORT_MESSAGE_HEADERS_MAX } from '@intafaced/contracts/support-categories';
import { localeNumber } from '@intafaced/i18n/display';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_CREATE,
  SUPPORT_CREATED_BY_REQUEST,
  SUPPORT_GET,
  SUPPORT_LIST_MINE,
  SUPPORT_REQUEST_FORMS,
} from '@intafaced/contracts/support-customer-procedures';
import { formAnswers, formReady, RequestTypeFields, type FormAnswers } from './SupportRequestForm';
import { useSupportFields } from './support-fields';
import { AppRead } from './agents-room/app-parts';
import { AnsweredPanel, MyRequestsPanel, NoRequestsYet } from './SupportRequestSide';
import { RequestFigures, RequestTable, SupportDeskFrame, SupportReach, SupportTabs } from './SupportDesk';

function answerText(field: SupportField | undefined, value: SupportFieldValue): string {
  if (typeof value === 'boolean') return value ? copyText('support.answer.yes') : copyText('support.answer.no');
  return field?.options?.find((option) => option.value === value)?.label ?? value;
}

const CUSTOMER_KEY = { awaiting_reply: 'customerAwaiting', open: 'customerOpen', solved: 'customerSolved' } as const;
const CUSTOMER_TONE = { awaiting_reply: 'accent', open: 'neutral', solved: 'up' } as const;
function CustomerStatusBadge({ row }: { row: Pick<Ticket, 'status' | 'customerStatus'> }) {
  const copy = deskCopy.useCopy();
  const shown = customerStatus(row);
  return (
    <Tag tone={CUSTOMER_TONE[shown]} data-testid="support-status" data-status={shown}>
      {copy.t(CUSTOMER_KEY[shown])}
    </Tag>
  );
}

function SupportAddressUnknown() {
  const copy = deskCopy.useCopy();
  return (
    <EmptyNote
      title={copy.t('unknownAddressTitle')}
      action={
        <a className="lt-button lt-button-secondary" href="/support">
          {copy.t('openSupport')}
        </a>
      }
    >
      {copy.t('unknownAddressBody')}
    </EmptyNote>
  );
}

type View = 'help' | 'requests' | 'new';
const VIEWS: readonly View[] = ['help', 'requests', 'new'];
const VIEW_KEY = { help: 'tabHelp', requests: 'tabRequests', new: 'tabNew' } as const;
const VIEW_HREF = { help: '/support', requests: SUPPORT_TICKETS_HREF, new: '/support/new' } as const;
const FILTER_KEY = { all: 'filterAll', active: 'filterActive', resolved: 'filterResolved', closed: 'filterClosed' } as const;
function supportPageTitleKey(route: SupportRoute): 'pageNewRequest' | 'pageMyRequests' | 'pageUnknown' | null {
  if (route.view === 'new') return 'pageNewRequest';
  if (route.view === 'requests') return 'pageMyRequests';
  if (route.view === 'unknown') return 'pageUnknown';
  return null;
}

export function Support({ path }: { path: string }) {
  const copy = deskCopy.useCopy();
  const titleKey = supportPageTitleKey(supportRoute(new URL(path, location.origin).pathname, new URL(path, location.origin).search));
  const api = useApi(),
    { userId } = useSession();
  const desktop = useAppProduct() === 'desktop';
  const url = new URL(path, location.origin);
  const route = supportRoute(url.pathname, url.search);
  const view: View = route.view === 'new' ? 'new' : route.view === 'help' || route.view === 'unknown' ? 'help' : 'requests';
  const action = useKitAction('support');
  const recovered = useRef<Ticket | null | undefined>(undefined);
  const createAction = useKitAction('support-create', {
    recover: async (reference) => {
      const read = await api.call(
        SUPPORT_CREATED_BY_REQUEST,
        { clientRequestId: reference },
        { accept: (row) => row === null || row.userId === userId },
      );
      recovered.current = read.ok ? read.data : undefined;
      return read;
    },
    done: () => {
      const found = recovered.current;
      recovered.current = undefined;
      reloadRequests();
      if (found) navigate(supportRequestHref(found.id));
      else if (found === null) setNotReached(location.pathname + location.search);
    },
  });
  const [notReached, setNotReached] = useState<string | null>(null);
  const followsId = route.view === 'new' ? (route.follows ?? null) : null;
  const followed = useResource(
    (signal) =>
      followsId
        ? api.call(SUPPORT_GET, { ticketId: followsId }, { signal, accept: (row) => row.id === followsId && row.userId === userId })
        : Promise.resolve({ ok: true as const, data: null }),
    `support-follows:${userId}:${followsId ?? ''}`,
  );
  const newRequest = (follows: Ticket | null) =>
    route.view === 'new' ? (
      <NewRequest
        key={`${userId}:${route.subject}`}
        action={createAction}
        subject={route.subject}
        follows={follows}
        onClearFollows={() => navigate(route.subject ? `${VIEW_HREF.new}?subject=${encodeURIComponent(route.subject)}` : VIEW_HREF.new)}
        onSent={(ticket) => {
          reloadRequests();
          navigate(supportRequestHref(ticket.id));
        }}
      />
    ) : null;
  const limit = 200;
  const tickets = useResource(
    (signal) => api.call(SUPPORT_LIST_MINE, { limit }, { signal, accept: (rows) => rows.every((row) => row.userId === userId) }),
    `support:${userId}:${limit}`,
  );
  const rated = useResource((signal) => readRatedTicketIds(api, signal), `support-rated:${userId}`);
  const ratedIds = rated.resource.status === 'ready' ? new Set(rated.resource.data) : null;
  function reloadRequests() {
    tickets.reload();
    rated.reload();
  }
  if (route.view === 'request')
    return (
      <SupportRequest
        key={route.id}
        id={route.id}
        action={action}
        mine={tickets}
        onUpdated={reloadRequests}
        onFollowUp={(ticket) => navigate(supportFollowUpHref(ticket.id))}
      />
    );
  if (route.view === 'badRequest') return <RequestNotFound mine={tickets} />;
  const newView =
    route.view === 'new' &&
    (followsId && followed.resource.status !== 'ready' ? (
      <KitRead resource={followed.resource} retry={followed.reload}>
        {() => null}
      </KitRead>
    ) : followed.resource.status === 'ready' && followed.resource.data && !canFollowUp(followed.resource.data.status) ? (
      <p role="note">
        {copy.t('followUpNotClosed')}{' '}
        <Button tone="secondary" onClick={() => navigate(supportRequestHref(followsId!))}>
          {copy.t('followUpOpenIt')}
        </Button>
      </p>
    ) : (
      newRequest(followsId && followed.resource.status === 'ready' ? followed.resource.data : null)
    ));
  const notice = (
    <>
      {notReached === path && (
        <p role="status" data-testid="support-create-not-reached">
          {copy.t('createNotReached')}
        </p>
      )}
      {route.view === 'new' ? createAction.feedback : action.feedback}
      {action.dialog}
      {createAction.dialog}
    </>
  );
  if (desktop) {
    const rows = tickets.resource.status === 'ready' ? tickets.resource.data : null;
    return (
      <SupportDeskFrame
        room="support"
        side={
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
              <MyRequestsPanel mine={tickets} />
              <SupportReach />
            </>
          )
        }
      >
        <SupportTabs view={view} />
        {route.view === 'requests' && <RequestFigures rows={rows} />}
        {route.view === 'requests' && (
          <AppRead resource={tickets.resource} retry={tickets.reload} rows={6}>
            {(mine) =>
              mine.length === 0 ? (
                <NoRequestsYet />
              ) : (
                <RequestTable rows={mine} ratedIds={ratedIds} onOpen={(id) => navigate(supportRequestHref(id))} />
              )
            }
          </AppRead>
        )}
        {route.view === 'help' && (
          <Pane
            title={titleKey ? copy.t(titleKey) : copyText('moreroutes.support')}
            level={1}
            sub={copyText('moreroutes.help.requests.and.your.conversation.with.the')}
          >
            <div className="support-help">
              <SupportHelpArticles action={action} onStartRequest={() => navigate(VIEW_HREF.new)} />
            </div>
          </Pane>
        )}
        {route.view === 'unknown' && (
          <Pane title={copy.t('pageUnknown')} level={1}>
            <SupportAddressUnknown />
          </Pane>
        )}
        {route.view === 'new' && (
          <Pane title={copy.t('pageNewRequest')} level={1} sub={copy.t('newIntro')}>
            {newView}
          </Pane>
        )}
        {notice}
      </SupportDeskFrame>
    );
  }
  if (route.view === 'requests' && tickets.resource.status === 'ready' && tickets.resource.data.length === 0) return <NoRequests />;
  const body = (
    <div className="lt-stack" data-room="support">
      <Segmented
        options={VIEWS.map((id) => ({ value: id, label: copy.t(VIEW_KEY[id]) }))}
        value={view}
        onChange={(next) => navigate(VIEW_HREF[next])}
        label={copy.t('tabsLabel')}
      />
      {route.view === 'help' && (
        <p data-testid="support-chat-link">
          <a className="lt-link lt-link-alone" href="/support/chat">
            <chatCopy.Copy k="openChat" />
          </a>
        </p>
      )}
      {route.view === 'help' && <SupportHelpArticles action={action} onStartRequest={() => navigate(VIEW_HREF.new)} />}
      {route.view === 'unknown' && <SupportAddressUnknown />}
      {route.view === 'requests' && (
        <KitRead resource={tickets.resource} retry={tickets.reload}>
          {(rows) => <RequestList rows={rows} ratedIds={ratedIds} onOpen={(id) => navigate(supportRequestHref(id))} />}
        </KitRead>
      )}
      {newView}
      {notice}
    </div>
  );
  const frame = {
    title: titleKey ? copy.t(titleKey) : copyText('moreroutes.support'),
    description: copyText('moreroutes.help.requests.and.your.conversation.with.the'),
    state: { kind: 'ready' as const },
  };
  return (
    <div className="support-room">
      {route.view === 'requests' ? (
        <RecordListTemplate {...frame} list={body} />
      ) : route.view === 'new' ? (
        <FlowTemplate {...frame} step={body} />
      ) : (
        <ReadingTemplate {...frame} body={body} />
      )}
    </div>
  );
}

function RequestList({ rows, ratedIds, onOpen }: { rows: Ticket[]; ratedIds: ReadonlySet<string> | null; onOpen: (id: string) => void }) {
  const copy = deskCopy.useCopy();
  const { timeZone } = usePreferences();
  const [filter, setFilter] = useState<StatusFilter>('all'),
    [text, setText] = useState('');
  const counts = statusCounts(rows);
  const shown = filterTickets(rows, filter, text);
  return (
    <section className="lt-stack" aria-label={copy.t('tabRequests')}>
      <p className="lt-hint">{copy.t('requestsIntro')}</p>
      <div className="lt-toolbar">
        <div className="lt-actions" role="group" aria-label={copy.t('filterLabel')}>
          {STATUS_FILTERS.map((id) => (
            <Button key={id} tone={filter === id ? 'primary' : 'secondary'} aria-pressed={filter === id} onClick={() => setFilter(id)}>
              {copy.t(FILTER_KEY[id])} <span aria-hidden="true">{counts[id]}</span>
            </Button>
          ))}
        </div>
        <TextField label={copy.t('searchRequests')} value={text} onChange={setText} maxLength={200} />
      </div>
      {shown.length === 0 ? (
        <EmptyNote title={copy.t('noMatchTitle')}>{copy.t('noMatchBody')}</EmptyNote>
      ) : (
        <ul className="lt-stack">
          {shown.map((row) => (
            <li key={row.id}>
              <Button
                tone="quiet"
                block
                data-testid="support-row"
                onClick={() => onOpen(row.id)}
                aria-label={copy.t('openRequest', { subject: row.subject })}
              >
                <span className="lt-stack">
                  <strong className="lt-wrap" lang="und">
                    {row.subject}
                  </strong>
                  <span className="lt-hint">
                    <span lang="zxx">{ticketReference(row.id)}</span> · {categoryLabel(row.category)} · {copy.t('lastActivity')}{' '}
                    <span lang="zxx">{stamp(row.updatedAt, timeZone)}</span>
                  </span>
                </span>
                {ratedIds && showRatePrompt(row.status, true, ratedIds.has(row.id)) ? (
                  <Tag tone="accent" data-testid="rate-chip">
                    {copy.t('rateChip')}
                  </Tag>
                ) : null}
                <CustomerStatusBadge row={row} />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function NewRequest({
  action,
  subject: drafted,
  follows,
  onClearFollows,
  onSent,
}: {
  action: KitAction;
  subject: string;
  follows: Ticket | null;
  onClearFollows: () => void;
  onSent: (ticket: Ticket) => void;
}) {
  const copy = deskCopy.useCopy();
  const api = useApi(),
    { userId } = useSession();
  const F = useSupportFields();
  const desktop = useAppProduct() === 'desktop';
  const draft = follows ? followUpDraft(follows, copy.t('followUpPrefix')) : null;
  const [category, setCategory] = useState(() => draft?.category ?? topicFromAddress() ?? 'other'),
    [subject, setSubject] = useState(draft?.subject ?? drafted),
    [body, setBody] = useState(''),
    [headers, setHeaders] = useState('');
  const sendHeaders = category === 'phishing' && headers.trim() !== '' ? headers.trim() : null;
  const headersTooLong = category === 'phishing' && headers.trim().length > SUPPORT_MESSAGE_HEADERS_MAX;
  const catalogue = useResource((signal) => api.call(SUPPORT_REQUEST_FORMS, undefined, { signal }), `support-forms:${userId}`);
  const forms = catalogue.resource.status === 'ready' ? catalogue.resource.data : null;
  const routes = useResource((signal) => api.call(SUPPORT_CATEGORIES, undefined, { signal }), `support-categories:${userId}`);
  const fraudRow =
    routes.resource.status === 'ready'
      ? routes.resource.data.categories.find((row) => row.id === category && row.routesTo === 'compliance')
      : undefined;
  const routeNote =
    category !== 'fraud_report'
      ? null
      : fraudRow?.refusal === null
        ? { key: 'fraudNote' as const, blocks: false }
        : routes.resource.status === 'ready'
          ? { key: 'fraudUnset' as const, blocks: true }
          : routes.resource.status === 'loading'
            ? { key: 'fraudChecking' as const, blocks: true }
            : { key: 'fraudUnread' as const, blocks: true };
  const [formId, setFormId] = useState(''),
    [answers, setAnswers] = useState<FormAnswers>({});
  const form = forms?.forms.find((row) => row.id === formId) ?? null;
  const sendForm = form && forms ? { formId: form.id, values: formAnswers(form, forms.fields, answers) } : null;
  const formOk = !form || !forms || formReady(form, forms.fields, answers);
  return (
    <section className={desktop ? 'support-new' : 'lt-stack'} aria-label={copy.t('tabNew')}>
      <form
        className={desktop ? 'support-form' : 'lt-stack'}
        onSubmit={(event) => {
          event.preventDefault();
          const clientRequestId = `create:${crypto.randomUUID()}`;
          let created: Ticket | null = null;
          action.stage({
            reference: clientRequestId,
            title: () => copyText('support.review.support.request'),
            confirm: () => copyText('support.send.request'),
            success: () => copyText('support.request.created'),
            content: () => (
              <KitDetails
                items={[
                  [copyText('support.category'), <span>{categoryLabel(category)}</span>],
                  [copyText('support.subject'), <span lang="und">{subject}</span>],
                  [copyText('support.message'), <span lang="und">{body}</span>],
                  ...(sendHeaders ? [[copy.t('headersField'), <span lang="und">{sendHeaders}</span>] as [string, ReactNode]] : []),
                  ...(form && sendForm && forms
                    ? [
                        [copy.t('requestTypeField'), <span lang="und">{form.name}</span>] as [string, ReactNode],
                        ...Object.entries(sendForm.values).map(([fieldId, value]) => {
                          const field = forms.fields.find((row) => row.id === fieldId);
                          return [field?.label ?? fieldId, <span lang="und">{answerText(field, value)}</span>] as [string, ReactNode];
                        }),
                      ]
                    : []),
                ]}
              />
            ),
            run: async () => {
              const result = await api.call(
                SUPPORT_CREATE,
                {
                  category,
                  subject: subject.trim(),
                  body: body.trim(),
                  ...(sendHeaders ? { messageHeaders: sendHeaders } : {}),
                  ...(follows ? { followsTicketId: follows.id } : {}),
                  ...(sendForm ? { form: sendForm } : {}),
                  clientRequestId,
                },
                {
                  accept: (row) =>
                    row.userId === userId && row.subject === subject.trim() && row.body === body.trim() && row.category === category,
                },
              );
              if (result.ok) created = result.data;
              return result;
            },
            done: () => {
              setSubject('');
              setBody('');
              setHeaders('');
              if (created) onSent(created);
            },
          });
        }}
      >
        {follows && (
          <p role="note">
            {copy.t('followUpBanner', { reference: ticketReference(follows.id) })}{' '}
            {desktop ? (
              <Key
                variant="grey"
                onClick={() => {
                  onClearFollows();
                  setSubject('');
                }}
              >
                {copy.t('followUpClear')}
              </Key>
            ) : (
              <Button
                type="button"
                tone="secondary"
                onClick={() => {
                  onClearFollows();
                  setSubject('');
                }}
              >
                {copy.t('followUpClear')}
              </Button>
            )}
          </p>
        )}
        {!desktop && <p className="lt-hint">{copy.t('newIntro')}</p>}
        <p role="note" className={desktop ? 'support-form__warn' : undefined}>
          {copy.t('newWarning')}
        </p>
        <Pair desktop={desktop}>
          <F.Select
            label={copy.t('topicField')}
            value={category}
            onChange={setCategory}
            options={CATEGORY_VALUES.map((value) => ({
              value,
              label: categoryLabel(value),
            }))}
          />
          <RequestTypeFields
            catalogue={forms}
            unread={catalogue.resource.status === 'failed'}
            formId={formId}
            onFormId={(id) => {
              setFormId(id);
              setAnswers({});
            }}
            answers={answers}
            onAnswers={setAnswers}
          />
        </Pair>
        <F.Text label={copy.t('subjectField')} lang="und" value={subject} onChange={setSubject} required maxLength={200} />
        <F.Area
          label={copy.t('messageField')}
          lang="und"
          value={body}
          onChange={setBody}
          maxLength={10000}
          rows={7}
          hint={copy.t('characters', { count: body.length, max: 10000 })}
        />
        {routeNote && <p role="note">{copy.t(routeNote.key)}</p>}
        {category === 'phishing' && (
          <>
            <p role="note">{copy.t('phishingNote')}</p>
            <F.Area
              label={copy.t('headersField')}
              lang="zxx"
              value={headers}
              onChange={setHeaders}
              rows={5}
              aria-invalid={headersTooLong}
              hint={
                <>
                  {copy.t('headersHint')} {copy.t('headersCharacters', { count: headers.length, max: SUPPORT_MESSAGE_HEADERS_MAX })}
                </>
              }
            />
            {headersTooLong && (
              <p className="lt-refusal" role="alert" data-testid="support__headers-cap">
                {copy.t('headersTooLong', {
                  max: localeNumber(SUPPORT_MESSAGE_HEADERS_MAX, undefined, 'en-US'),
                  count: localeNumber(headers.trim().length, undefined, 'en-US'),
                })}
              </p>
            )}
          </>
        )}
        {desktop ? (
          <div className="support-form__send">
            <Key
              variant="lime"
              type="submit"
              disabled={action.disabled || !subject.trim() || !body.trim() || !formOk || routeNote?.blocks === true || headersTooLong}
            >
              {copy.t('reviewRequest')}
            </Key>
          </div>
        ) : (
          <Button
            type="submit"
            tone="primary"
            disabled={action.disabled || !subject.trim() || !body.trim() || !formOk || routeNote?.blocks === true || headersTooLong}
          >
            {copy.t('reviewRequest')}
          </Button>
        )}
      </form>
      {!desktop && (
        <aside className="lt-stack">
          <h3>{copy.t('tipsHeading')}</h3>
          <ul>
            <li>{copy.t('tipWhat')}</li>
            <li>{copy.t('tipSee')}</li>
            <li>{copy.t('tipWhen')}</li>
            <li>{copy.t('tipRef')}</li>
          </ul>
        </aside>
      )}
    </section>
  );
}

function Pair({ desktop, children }: { desktop: boolean; children: ReactNode }) {
  return desktop ? <div className="support-form__pair">{children}</div> : <>{children}</>;
}

function SupportTips() {
  const copy = deskCopy.useCopy();
  return (
    <Pane title={copy.t('tipsHeading')}>
      <ul className="support-tips">
        <li>{copy.t('tipWhat')}</li>
        <li>{copy.t('tipSee')}</li>
        <li>{copy.t('tipWhen')}</li>
        <li>{copy.t('tipRef')}</li>
      </ul>
    </Pane>
  );
}
