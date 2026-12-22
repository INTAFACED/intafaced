import { useState, type ReactNode } from 'react';
import { Col, DeadEnd, Grid, Key, Panel, PhoneHead, OnlyOn, useAppProduct } from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-wayin.css';
import type { SupportAttachment } from '@intafaced/contracts/support-attachments';
import {
  SUPPORT_EVENTS,
  SUPPORT_GET,
  SUPPORT_LIST_COMMENTS,
  SUPPORT_MY_LINKED_RECORDS,
  SUPPORT_MY_TICKET_PROPERTIES,
  SUPPORT_REQUEST_TEAM,
} from '@intafaced/contracts/support-customer-procedures';
import { SUPPORT_READ_ACCESS } from '@intafaced/contracts/support-read-grants';
import { useKept } from '../../shared/kept';
import { usePreferences } from '../../shared/preferences';
import { useResource, type Resource } from '../../shared/resource';
import { useApi, useSession } from '../session';
import { AppRead } from './agents-room/app-parts';
import { readTicketFiles } from './support-calls';
import { categoryLabel } from './support-category';
import { deskCopy } from './support-desk-copy';
import { canReply, supportNewHref, SUPPORT_TICKETS_HREF } from './support-desk';
import type { Ticket } from './support-schemas';
import { whenWords } from './support-when';
import { SupportReadAccess } from './SupportReadAccess';
import { FILES_PAGE, SupportRate, SupportReply, useSupportRating } from './SupportReply';
import {
  AnsweredPanel,
  MyRequestsPanel,
  NoRequestsYet,
  RequestDetails,
  RequestReference,
  RequestStatusWord,
  solvedArticleHref,
  typeWords,
  useArticles,
  type MyRequests,
} from './SupportRequestSide';
import { SupportThread } from './SupportThread';
import { RequestInbox, RequestKnown, SupportDeskFrame } from './SupportDesk';
import type { KitAction } from './volt-action';
import { KitLimit } from './volt-parts';

function isTicketNotFound(failure: { code?: string; status?: number }): boolean {
  return failure.code === 'support.not_found' || (failure.status === 404 && failure.code === 'NOT_FOUND');
}

function RequestRoom({
  title,
  main,
  side,
  children,
  mine,
  current = null,
}: {
  title: string;
  main: ReactNode;
  side: ReactNode;
  children?: ReactNode;
  mine?: MyRequests;
  current?: string | null;
}) {
  const desktop = useAppProduct() === 'desktop';
  if (desktop)
    return (
      <SupportDeskFrame room="support-request" side={side} rail={mine && <RequestInbox mine={mine} current={current} />}>
        {main}
        {children}
      </SupportDeskFrame>
    );
  return (
    <div data-room="support-request" data-system="app" className="app-shell app-scope">
      <PhoneHead title={title} />
      <Grid>
        <Col span={8} stack>
          {main}
        </Col>
        <Col span={4} stack="col">
          {side}
        </Col>
      </Grid>
      {children}
    </div>
  );
}

export function RequestNotFound({ mine }: { mine: MyRequests }) {
  const copy = deskCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  return (
    <RequestRoom
      title={copy.t('reference')}
      mine={desktop ? mine : undefined}
      main={
        <Panel label={copy.t('badRequestTitle')}>
          <DeadEnd
            title={copy.t('badRequestTitle')}
            icon="alert"
            keys={
              <>
                <Key variant="lime" href={SUPPORT_TICKETS_HREF}>
                  {copy.t('pageMyRequests')}
                </Key>
                <Key variant="grey" href={supportNewHref()}>
                  {copy.t('pageNewRequest')}
                </Key>
              </>
            }
          >
            <p>{copy.t('badRequestBody')}</p>
          </DeadEnd>
        </Panel>
      }
      side={
        <>
          {!desktop && <MyRequestsPanel mine={mine} canStart={false} />}
          <AnsweredPanel />
        </>
      }
    />
  );
}

export function NoRequests() {
  const copy = deskCopy.useCopy();
  return <RequestRoom title={copy.t('pageMyRequests')} main={<NoRequestsYet />} side={<AnsweredPanel />} />;
}

const NOTHING: readonly never[] = [];
const dataOf = <T,>(resource: Resource<T>): T | null => (resource.status === 'ready' ? resource.data : null);
function useSteady<T>({ resource, reload }: { resource: Resource<T>; reload: () => void }): { resource: Resource<T>; reload: () => void } {
  const kept = useKept(dataOf(resource));
  return { reload, resource: resource.status === 'loading' && kept !== null ? { status: 'ready', data: kept } : resource };
}

export function SupportRequest({
  id,
  action,
  mine,
  onUpdated,
  onFollowUp,
}: {
  id: string;
  action: KitAction;
  mine: MyRequests;
  onUpdated: () => void;
  onFollowUp: (ticket: Ticket) => void;
}) {
  const copy = deskCopy.useCopy();
  const api = useApi(),
    { userId } = useSession();
  const own = `${userId}:${id}`;
  const [limit, setLimit] = useState(50),
    [checking, setChecking] = useState<SupportAttachment[] | null>(null);
  const detail = useSteady(
    useResource(
      (signal) => api.call(SUPPORT_GET, { ticketId: id }, { signal, accept: (row) => row.id === id && row.userId === userId }),
      `support-detail:${own}`,
    ),
  );
  const properties = useResource(
    (signal) => api.call(SUPPORT_MY_TICKET_PROPERTIES, { ticketId: id }, { signal }),
    `support-properties:${own}`,
  );
  const comments = useSteady(
    useResource(
      (signal) =>
        api.call(SUPPORT_LIST_COMMENTS, { ticketId: id, limit }, { signal, accept: (rows) => rows.every((row) => row.ticketId === id) }),
      `support-comments:${own}:${limit}`,
    ),
  );
  const events = useSteady(
    useResource(
      (signal) =>
        api.call(SUPPORT_EVENTS, { ticketId: id, limit: 500 }, { signal, accept: (rows) => rows.every((row) => row.ticketId === id) }),
      `support-thread-events:${own}`,
    ),
  );
  const files = useSteady(useResource((signal) => readTicketFiles(api, id, userId, FILES_PAGE, signal), `support-files:${own}`));
  const records = useSteady(
    useResource((signal) => api.call(SUPPORT_MY_LINKED_RECORDS, { ticketId: id }, { signal }), `support-records:${own}`),
  );
  const team = useSteady(useResource((signal) => api.call(SUPPORT_REQUEST_TEAM, { ticketId: id }, { signal }), `support-team:${own}`));
  const access = useSteady(
    useResource(
      (signal) => api.call(SUPPORT_READ_ACCESS, { ticketId: id }, { signal, accept: (row) => row.ticketId === id }),
      `support-read-access:${own}`,
    ),
  );
  const articles = useArticles();
  const desktop = useAppProduct() === 'desktop';
  if (detail.resource.status === 'failed' && isTicketNotFound(detail.resource.failure)) return <RequestNotFound mine={mine} />;
  const names = new Map((dataOf(team.resource) ?? NOTHING).map((row) => [row.id, row.name]));
  const changed = () => {
    for (const read of [detail, comments, events, files, records, team, access]) read.reload();
    onUpdated();
  };
  const ticket = dataOf(detail.resource);
  return (
    <RequestRoom
      title={copy.t('reference')}
      mine={desktop ? mine : undefined}
      current={id}
      main={
        <section className="app-panel" aria-label={copy.t('conversation')}>
          <AppRead resource={detail.resource} retry={detail.reload} rows={4}>
            {(row) => (
              <>
                <RequestHead ticket={row} type={typeWords(properties.resource)} />
                <AppRead resource={comments.resource} retry={comments.reload}>
                  {(said) => (
                    <SupportThread
                      ticket={row}
                      comments={said}
                      events={dataOf(events.resource) ?? NOTHING}
                      files={checking ?? dataOf(files.resource) ?? NOTHING}
                      records={dataOf(records.resource) ?? NOTHING}
                      names={names}
                      article={solvedArticleHref(row, articles.resource)}
                      more={
                        said.length >= limit && (
                          <li>
                            <KitLimit count={said.length} limit={limit} cap={500} onChange={setLimit} />
                          </li>
                        )
                      }
                    />
                  )}
                </AppRead>
                {files.resource.status === 'failed' && (
                  <AppRead resource={files.resource} retry={files.reload}>
                    {() => null}
                  </AppRead>
                )}
                <RequestAnswer key={row.id} ticket={row} onChanged={changed} onFiles={setChecking} onFollowUp={() => onFollowUp(row)} />
              </>
            )}
          </AppRead>
        </section>
      }
      side={
        <>
          {ticket && (
            <>
              <RequestDetails ticket={ticket} properties={properties.resource} action={action} onRefresh={changed} />
              <SupportReadAccess ticket={ticket} access={access} names={names} />
            </>
          )}
          {desktop && !ticket && <RequestKnown mine={mine} id={id} />}
          {desktop && !ticket && <AnsweredPanel />}
          {!desktop && <MyRequestsPanel mine={mine} />}
        </>
      }
    >
      {!(action.result?.ok && !action.disabled) && action.feedback}
      {action.dialog}
    </RequestRoom>
  );
}

function RequestHead({ ticket, type }: { ticket: Ticket; type: string | null }) {
  const copy = deskCopy.useCopy();
  const { timeZone } = usePreferences();
  const Heading = useAppProduct() === 'desktop' ? 'h1' : 'h2';
  return (
    <header className="app-reqhead">
      <div className="app-reqhead__top">
        <Heading className="app-reqhead__title" lang="und">
          {ticket.subject}
        </Heading>
        <RequestStatusWord row={ticket} tested />
      </div>
      <p className="app-reqhead__meta">
        <span>
          {copy.t('reference')}{' '}
          <b>
            <RequestReference id={ticket.id} />
          </b>
        </span>
        {type && (
          <span>
            {copy.t('typeRow')} <b>{type}</b>
          </span>
        )}
        <OnlyOn on="desktop">
          <span>
            {copy.t('topic')} <b>{categoryLabel(ticket.category)}</b>
          </span>
        </OnlyOn>
        <span>
          {copy.t('started')} <b lang="zxx">{whenWords(ticket.createdAt, timeZone)}</b>
        </span>
      </p>
    </header>
  );
}

function RequestAnswer({
  ticket,
  onChanged,
  onFiles,
  onFollowUp,
}: {
  ticket: Ticket;
  onChanged: () => void;
  onFiles: (rows: SupportAttachment[] | null) => void;
  onFollowUp: () => void;
}) {
  const rating = useSupportRating(ticket);
  const rateable = ticket.status === 'resolved' || !canReply(ticket.status);
  return (
    <>
      {rateable && <SupportRate ticket={ticket} rating={rating} onRated={onChanged} />}
      <SupportReply
        ticket={ticket}
        rating={rateable && dataOf(rating.resource) === null}
        onSent={onChanged}
        onFiles={onFiles}
        onFollowUp={onFollowUp}
      />
    </>
  );
}
