// volt-room: /support
// volt-room: /support/tickets
// volt-room: /support/tickets/:ticketId
// volt-room: /support/new
import { useRef, useState, type ReactNode } from 'react';
import { Button, Segmented, Tag } from '@intafaced/ui/lit';
import { FlowTemplate, ReadingTemplate, RecordListTemplate, SelectField, TextAreaField, TextField } from '@intafaced/ui/lit/templates';
import { usePreferences } from '../../shared/preferences';
import { useResource } from '../../shared/resource';
import { isHiddenPath } from '../../app/feature-registry';
import { stamp } from '../../shared/time';
import { useApi, useSession } from '../session';
import { t as copyText } from './copy';
import { categoryLabel, topicFromAddress } from './support-category';
import { KitDetails, useKitAction, type KitAction } from './volt-action';
import { EmptyNote, KitRead } from './volt-parts';
import { SupportHelpArticles } from './SupportHelpArticles';
import { chatCopy } from './support-chat-copy';
import { CustomerStatusBadge, RequestNotFound, SupportAddressUnknown, SupportRequest } from './SupportRequest';
import { navigate } from '../../app/location';
import { deskCopy } from './support-desk-copy';
import {
  STATUS_FILTERS,
  filterTickets,
  canFollowUp,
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

/** An answer as the review step reads it: a choice by its label, a box as yes or no, text as typed. */
function answerText(field: SupportField | undefined, value: SupportFieldValue): string {
  if (typeof value === 'boolean') return value ? copyText('support.answer.yes') : copyText('support.answer.no');
  return field?.options?.find((option) => option.value === value)?.label ?? value;
}

type View = 'help' | 'requests' | 'new';
const VIEWS: readonly View[] = ['help', 'requests', 'new'];
const VIEW_KEY = { help: 'tabHelp', requests: 'tabRequests', new: 'tabNew' } as const;
/** Each tab is an address of its own (SP-tickets-01), so a request, the list and the form can be linked and reloaded. */
const VIEW_HREF = { help: '/support', requests: SUPPORT_TICKETS_HREF, new: '/support/new' } as const;
const FILTER_KEY = { all: 'filterAll', active: 'filterActive', resolved: 'filterResolved', closed: 'filterClosed' } as const;
/** The page title for each support address. */
function supportPageTitleKey(route: SupportRoute): 'pageNewRequest' | 'pageMyRequests' | 'pageRequest' | 'pageUnknown' | null {
  if (route.view === 'new') return 'pageNewRequest';
  if (route.view === 'requests') return 'pageMyRequests';
  if (route.view === 'request' || route.view === 'badRequest') return 'pageRequest';
  if (route.view === 'unknown') return 'pageUnknown';
  return null;
}

/**
 * The support desk: published answers (/support), your requests (/support/tickets, one at /support/tickets/:id) and a new
 * request (/support/new). Everything the support service offers a signed-in person is here: reply, close, rate, attach a
 * file, and feedback on help articles.
 */
export function Support({ path }: { path: string }) {
  const copy = deskCopy.useCopy();
  const titleKey = supportPageTitleKey(supportRoute(new URL(path, location.origin).pathname, new URL(path, location.origin).search));
  const api = useApi(),
    { userId } = useSession();
  const url = new URL(path, location.origin);
  const route = supportRoute(url.pathname, url.search);
  const view: View = route.view === 'new' ? 'new' : route.view === 'help' || route.view === 'unknown' ? 'help' : 'requests';
  // Replies, closing, rating, attaching and article feedback share one action with no recovery lookup, as before.
  const action = useKitAction('support');
  // A new request has its own action, because only its key can be read back (support.createdByRequest): a lost answer is
  // recovered by that read, never by sending again. `recovered` holds what the read found: the stored request to open, or
  // null when that send never reached the service.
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
  // The address where the "that send did not reach us" notice belongs; it goes once the person moves on.
  const [notReached, setNotReached] = useState<string | null>(null);
  // A follow-up names the request it follows in the address (/support/new?follows=<id>), so it survives a reload and
  // leaving the form drops it. The request is read back as the person's own; one that is not theirs links nothing.
  const followsId = route.view === 'new' ? (route.follows ?? null) : null;
  const followed = useResource(
    (signal) =>
      followsId
        ? api.call(SUPPORT_GET, { ticketId: followsId }, { signal, accept: (row) => row.id === followsId && row.userId === userId })
        : Promise.resolve({ ok: true as const, data: null }),
    `support-follows:${userId}:${followsId ?? ''}`,
  );
  // One form for a new request. Its key leaves out what it follows, so dropping the follow-up keeps what was typed.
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
  // Which requests already carry a rating. A failed read shows no chip rather than a wrong one.
  const rated = useResource((signal) => readRatedTicketIds(api, signal), `support-rated:${userId}`);
  const ratedIds = rated.resource.status === 'ready' ? new Set(rated.resource.data) : null;
  function reloadRequests() {
    tickets.reload();
    rated.reload();
  }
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
      {route.view === 'request' && (
        <SupportRequest
          key={route.id}
          id={route.id}
          action={action}
          onUpdated={reloadRequests}
          onBack={() => navigate(SUPPORT_TICKETS_HREF)}
          onFollowUp={(ticket) => navigate(supportFollowUpHref(ticket.id))}
        />
      )}
      {route.view === 'badRequest' && <RequestNotFound />}
      {route.view === 'unknown' && <SupportAddressUnknown />}
      {route.view === 'requests' && (
        <KitRead resource={tickets.resource} retry={tickets.reload}>
          {(rows) => (
            <RequestList
              rows={rows}
              ratedIds={ratedIds}
              onOpen={(id) => navigate(supportRequestHref(id))}
              onStart={() => navigate(VIEW_HREF.new)}
            />
          )}
        </KitRead>
      )}
      {route.view === 'new' &&
        (followsId && followed.resource.status !== 'ready' ? (
          // The form waits for the followed request, so its draft is there before anything is typed; a failed read says
          // so with a retry. One slot for the form either way, so dropping the follow-up keeps what was typed.
          <KitRead resource={followed.resource} retry={followed.reload}>
            {() => null}
          </KitRead>
        ) : followed.resource.status === 'ready' && followed.resource.data && !canFollowUp(followed.resource.data.status) ? (
          // A request that is still open takes the reply itself; it is not followed.
          <p role="note">
            {copy.t('followUpNotClosed')}{' '}
            <Button tone="secondary" onClick={() => navigate(supportRequestHref(followsId!))}>
              {copy.t('followUpOpenIt')}
            </Button>
          </p>
        ) : (
          newRequest(followsId && followed.resource.status === 'ready' ? followed.resource.data : null)
        ))}
      {notReached === path && (
        <p role="status" data-testid="support-create-not-reached">
          {copy.t('createNotReached')}
        </p>
      )}
      {route.view === 'new' ? createAction.feedback : action.feedback}
      {action.dialog}
      {createAction.dialog}
    </div>
  );
  const frame = {
    title: titleKey ? copy.t(titleKey) : copyText('moreroutes.support'),
    description: copyText('moreroutes.help.requests.and.your.conversation.with.the'),
    state: { kind: 'ready' as const },
  };
  // Your requests (/support/tickets) and one request (/support/tickets/:id) are records: the list on the record-list
  // template, one request as its own record page. A new request (/support/new) is on the flow template; Help stays on
  // the reading template.
  if (route.view === 'requests') return <RecordListTemplate {...frame} list={body} />;
  if (route.view === 'request' || route.view === 'badRequest')
    return <RecordListTemplate {...frame} detailOnly list={null} detail={body} />;
  if (route.view === 'new') return <FlowTemplate {...frame} step={body} />;
  return <ReadingTemplate {...frame} body={body} />;
}

export function RequestList({
  rows,
  ratedIds,
  onOpen,
  onStart,
}: {
  rows: Ticket[];
  /** Ids that carry a rating, or null while that is unread or unreadable (no chip is shown then). */
  ratedIds: ReadonlySet<string> | null;
  onOpen: (id: string) => void;
  onStart: () => void;
}) {
  const copy = deskCopy.useCopy();
  const { timeZone } = usePreferences();
  const [filter, setFilter] = useState<StatusFilter>('all'),
    [text, setText] = useState('');
  const counts = statusCounts(rows);
  const shown = filterTickets(rows, filter, text);
  if (rows.length === 0)
    return (
      <EmptyNote title={copy.t('noRequestsTitle')} action={<Button onClick={onStart}>{copy.t('startRequest')}</Button>}>
        {copy.t('noRequestsBody')}
      </EmptyNote>
    );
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
  /** A subject drafted from the address (the words of a help search that found nothing). */
  subject: string;
  follows: Ticket | null;
  onClearFollows: () => void;
  onSent: (ticket: Ticket) => void;
}) {
  const copy = deskCopy.useCopy();
  const api = useApi(),
    { userId } = useSession();
  const depositsHidden = isHiddenPath('/uc/recharge');
  const draft = follows ? followUpDraft(follows, copy.t('followUpPrefix')) : null;
  const [category, setCategory] = useState(() => draft?.category ?? topicFromAddress() ?? 'other'),
    [subject, setSubject] = useState(draft?.subject ?? drafted),
    [body, setBody] = useState(''),
    [headers, setHeaders] = useState('');
  const sendHeaders = category === 'phishing' && headers.trim() !== '' ? headers.trim() : null;
  // A paste over the cap is refused with the cap, never cut short: what was pasted is what would be sent.
  const headersTooLong = category === 'phishing' && headers.trim().length > SUPPORT_MESSAGE_HEADERS_MAX;
  // The request types the desk set up, each with its questions (SP-tickets-03). Unread or none: a general request.
  const catalogue = useResource((signal) => api.call(SUPPORT_REQUEST_FORMS, undefined, { signal }), `support-forms:${userId}`);
  const forms = catalogue.resource.status === 'ready' ? catalogue.resource.data : null;
  // Where each category goes (SP-tickets-01): a fraud report goes to compliance, or cannot be sent and says why.
  const routes = useResource((signal) => api.call(SUPPORT_CATEGORIES, undefined, { signal }), `support-categories:${userId}`);
  // A fraud report can be sent only when the service says where it goes; anything else (unread, refused, or a service
  // that does not list it) blocks the send and says why.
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
    <section className="lt-stack" aria-label={copy.t('tabNew')}>
      <form
        className="lt-stack"
        onSubmit={(event) => {
          event.preventDefault();
          // One key per decision: a double tap or a retry of this review returns the first ticket instead of a second, and a
          // lost answer is read back by this key (support.createdByRequest) instead of being sent again.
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
                  clientRequestId: `create:${crypto.randomUUID()}`,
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
          </p>
        )}
        <p className="lt-hint">{copy.t('newIntro')}</p>
        <p role="note">{copy.t('newWarning')}</p>
        <SelectField
          label={copy.t('topicField')}
          value={category}
          onChange={setCategory}
          options={CATEGORY_VALUES.filter((value) => !(depositsHidden && value === 'deposit_withdraw')).map((value) => ({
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
        <TextField label={copy.t('subjectField')} lang="und" value={subject} onChange={setSubject} required maxLength={200} />
        <TextAreaField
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
            <TextAreaField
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
        <Button
          type="submit"
          tone="primary"
          disabled={action.disabled || !subject.trim() || !body.trim() || !formOk || routeNote?.blocks === true || headersTooLong}
        >
          {copy.t('reviewRequest')}
        </Button>
      </form>
      <aside className="lt-stack">
        <h3>{copy.t('tipsHeading')}</h3>
        <ul>
          <li>{copy.t('tipWhat')}</li>
          <li>{copy.t('tipSee')}</li>
          <li>{copy.t('tipWhen')}</li>
          <li>{copy.t('tipRef')}</li>
        </ul>
      </aside>
    </section>
  );
}
