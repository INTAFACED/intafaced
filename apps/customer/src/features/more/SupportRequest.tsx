import { useState, type ReactNode } from 'react';
import { Col, DeadEnd, Fail, Grid, Key, Lines, Panel, Skel, StatusWord, TextAreaField, type Line } from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-wayin.css';
import { Tag } from '@intafaced/ui/lit';
import { usePreferences } from '../../shared/preferences';
import { useResource, type Resource } from '../../shared/resource';
import { stamp } from '../../shared/time';
import { useApi, useSession } from '../session';
import { t as copyText } from './copy';
import { KitDetails, type KitAction } from './volt-action';
import { EmptyNote, KitLimit } from './volt-parts';
import { SupportEvents } from './SupportEvents';
import { supportEventsCopy } from './support-events-copy';
import { deskCopy } from './support-desk-copy';
import { canFollowUp, canReply, customerStatus, replyReopens, SUPPORT_TICKETS_HREF, ticketReference } from './support-desk';
import { SupportRequestActions } from './SupportRequestActions';
import { SupportReadAccess } from './SupportReadAccess';
import { type MyTicketProperties, type Ticket } from './support-schemas';
import {
  SUPPORT_COMMENT,
  SUPPORT_GET,
  SUPPORT_LIST_COMMENTS,
  SUPPORT_MY_TICKET_PROPERTIES,
} from '@intafaced/contracts/support-customer-procedures';
import { plainSupportResult } from './support-refusal';

const STATUS_KEY = {
  open: 'statusOpen',
  pending: 'statusPending',
  on_hold: 'statusOnHold',
  resolved: 'statusResolved',
  closed: 'statusClosed',
} as const;
const STATUS_HELP_KEY = {
  open: 'statusOpenHelp',
  pending: 'statusPendingHelp',
  on_hold: 'statusOnHoldHelp',
  resolved: 'statusResolvedHelp',
  closed: 'statusClosedHelp',
} as const;

function isTicketNotFound(failure: { code?: string; status?: number }): boolean {
  return failure.code === 'support.not_found' || (failure.status === 404 && failure.code === 'NOT_FOUND');
}

const CUSTOMER_KEY = { awaiting_reply: 'customerAwaiting', open: 'customerOpen', solved: 'customerSolved' } as const;
const CUSTOMER_TONE = { awaiting_reply: 'accent', open: 'neutral', solved: 'up' } as const;
const CUSTOMER_WORD = { awaiting_reply: 'live', open: 'plain', solved: 'done' } as const;

export function CustomerStatusBadge({ row }: { row: Pick<Ticket, 'status' | 'customerStatus'> }) {
  const copy = deskCopy.useCopy();
  const shown = customerStatus(row);
  return (
    <Tag tone={CUSTOMER_TONE[shown]} data-testid="support-status" data-status={shown}>
      {copy.t(CUSTOMER_KEY[shown])}
    </Tag>
  );
}

function RequestStatusWord({ row, tested = false }: { row: Pick<Ticket, 'status' | 'customerStatus'>; tested?: boolean }) {
  const copy = deskCopy.useCopy();
  const shown = customerStatus(row);
  return (
    <span data-testid={tested ? 'support-status' : undefined} data-status={shown}>
      <StatusWord tone={CUSTOMER_WORD[shown]}>{copy.t(CUSTOMER_KEY[shown])}</StatusWord>
    </span>
  );
}

export function RequestNotFound() {
  const copy = deskCopy.useCopy();
  return (
    <div data-room="support-request" data-system="app" className="app-shell app-scope">
      <Panel label={copy.t('badRequestTitle')}>
        <DeadEnd
          title={copy.t('badRequestTitle')}
          icon="alert"
          keys={
            <Key variant="grey" href={SUPPORT_TICKETS_HREF}>
              {copy.t('openMyRequests')}
            </Key>
          }
        >
          <p>{copy.t('badRequestBody')}</p>
        </DeadEnd>
      </Panel>
    </div>
  );
}

export function SupportAddressUnknown() {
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

function propertyRows(props: MyTicketProperties | null, t: ReturnType<typeof deskCopy.useCopy>['t'], failed = false): Line[] {
  if (failed) return [{ label: t('propertiesRow'), value: t('propertiesUnread') }];
  if (!props) return [];
  if (props.status !== 'ok') return [{ label: t('propertiesRow'), value: t('propertiesUnset') }];
  const rows: Line[] = [];
  if (props.priority)
    rows.push({ label: t('priorityRow'), value: props.priority.value ? t(`priority_${props.priority.value}`) : t('propertyNone') });
  if (props.ticketType)
    rows.push({ label: t('typeRow'), value: props.ticketType.value ? t(`type_${props.ticketType.value}`) : t('propertyNone') });
  return rows;
}

function AppRead<T>({
  resource,
  retry,
  rows = 2,
  children,
}: {
  resource: Resource<T>;
  retry: () => void;
  rows?: number;
  children: (data: T) => ReactNode;
}) {
  const copy = deskCopy.useCopy();
  if (resource.status === 'loading') return <Skel rows={rows} label={copy.t('readWaiting')} />;
  if (resource.status === 'failed')
    return (
      <Fail
        name={copy.t('readFailed')}
        action={
          <Key variant="grey" onClick={retry}>
            {copy.t('readRetry')}
          </Key>
        }
      />
    );
  return <>{children(resource.data)}</>;
}

export function SupportRequest({
  id,
  action,
  onUpdated,
  onBack,
  onFollowUp,
}: {
  id: string;
  action: KitAction;
  onUpdated: () => void;
  onBack: () => void;
  onFollowUp: (ticket: Ticket) => void;
}) {
  const copy = deskCopy.useCopy();
  const api = useApi(),
    { userId } = useSession(),
    { timeZone } = usePreferences();
  const [limit, setLimit] = useState(50),
    [reply, setReply] = useState('');
  const detail = useResource(
      (signal) => api.call(SUPPORT_GET, { ticketId: id }, { signal, accept: (row) => row.id === id && row.userId === userId }),
      `support-detail:${userId}:${id}`,
    ),
    properties = useResource(
      (signal) => api.call(SUPPORT_MY_TICKET_PROPERTIES, { ticketId: id }, { signal }),
      `support-properties:${userId}:${id}`,
    ),
    comments = useResource(
      (signal) =>
        api.call(SUPPORT_LIST_COMMENTS, { ticketId: id, limit }, { signal, accept: (rows) => rows.every((row) => row.ticketId === id) }),
      `support-comments:${userId}:${id}:${limit}`,
    );
  if (detail.resource.status === 'failed' && isTicketNotFound(detail.resource.failure)) return <RequestNotFound />;
  const keys = (
    <div className="app-keys">
      <Key variant="quiet" onClick={onBack}>
        {copy.t('back')}
      </Key>
      <Key
        variant="grey"
        onClick={() => {
          detail.reload();
          comments.reload();
        }}
      >
        {copy.t('refresh')}
      </Key>
    </div>
  );
  const sendReply = (ticket: Ticket) =>
    action.stage({
      title: () => copyText('support.review.reply'),
      reference: id,
      confirm: () => copyText('support.send.reply'),
      success: () => copyText('support.reply.posted'),
      content: () => (
        <KitDetails
          items={[
            [supportEventsCopy.t('originalRequest'), <span lang="zxx">{ticketReference(id)}</span>],
            [copyText('support.status'), deskCopy.t(STATUS_KEY[ticket.status])],
            [copyText('support.subject'), <span lang="und">{ticket.subject}</span>],
            [copyText('support.reply'), <span lang="und">{reply}</span>],
          ]}
        />
      ),
      run: async () =>
        plainSupportResult(
          await api.call(
            SUPPORT_COMMENT,
            { ticketId: id, body: reply.trim(), clientRequestId: `reply:${id}:${ticket.updatedAt}` },
            {
              accept: (row) => row.ticketId === id && row.authorId === userId && row.authorRole === 'user' && row.body === reply.trim(),
            },
          ),
          { 'support.idempotency_conflict': 'refuseReplyChanged' },
        ),
      done: () => {
        setReply('');
        comments.reload();
        detail.reload();
        onUpdated();
      },
    });
  return (
    <div data-room="support-request" data-system="app" className="app-shell app-scope">
      <AppRead resource={detail.resource} retry={detail.reload} rows={4}>
        {(ticket) => {
          const held = action.disabled || !reply.trim();
          return (
            <Grid>
              <Col span={8} stack>
                <section className="app-panel" aria-label={copy.t('conversation')}>
                  <header className="app-reqhead">
                    <div className="app-reqhead__top">
                      <h2 className="app-reqhead__title" lang="und">
                        {ticket.subject}
                      </h2>
                      <RequestStatusWord row={ticket} tested />
                    </div>
                    <p className="app-reqhead__meta">
                      <span>
                        {copy.t('reference')} <b lang="zxx">{ticketReference(ticket.id)}</b>
                      </span>
                      <span>
                        {copy.t('started')} <b lang="zxx">{stamp(ticket.createdAt, timeZone)}</b>
                      </span>
                    </p>
                    <p className="app-reqhead__help">{copy.t(STATUS_HELP_KEY[ticket.status])}</p>
                    {keys}
                  </header>
                  <ol className="app-thread">
                    <li className="app-msg app-msg--me" data-author="you">
                      <span className="app-msg__who">
                        <b>{copy.t('fromYou')}</b> · <span lang="zxx">{stamp(ticket.createdAt, timeZone)}</span>
                      </span>
                      <p className="app-msg__bubble" lang="und">
                        {ticket.body}
                      </p>
                    </li>
                    <AppRead resource={comments.resource} retry={comments.reload}>
                      {(rows) => (
                        <>
                          {rows.length === 0 ? (
                            <li className="app-sysline">{copy.t('noRepliesYet')}</li>
                          ) : (
                            rows.map((row) => (
                              <li
                                key={row.id}
                                className={row.authorRole === 'user' ? 'app-msg app-msg--me' : 'app-msg'}
                                data-author={row.authorRole === 'user' ? 'you' : 'team'}
                              >
                                <span className="app-msg__who">
                                  <b>{copy.t(row.authorRole === 'user' ? 'fromYou' : 'fromTeam')}</b> ·{' '}
                                  <span lang="zxx">{stamp(row.createdAt, timeZone)}</span>
                                </span>
                                <p className="app-msg__bubble" lang="und">
                                  {row.body}
                                </p>
                              </li>
                            ))
                          )}
                          {rows.length >= limit && (
                            <li>
                              <KitLimit count={rows.length} limit={limit} cap={500} onChange={setLimit} />
                            </li>
                          )}
                        </>
                      )}
                    </AppRead>
                  </ol>
                  <SupportEvents ticketId={ticket.id} ticketUpdatedAt={ticket.updatedAt} />
                  {canReply(ticket.status) ? (
                    <div className="app-composer">
                      <TextAreaField
                        label={copy.t('replyLabel')}
                        lang="und"
                        value={reply}
                        onChange={(event) => setReply(event.target.value)}
                        maxLength={10000}
                        rows={4}
                        hint={copy.t('replyHint')}
                      />
                      <div className="app-composer__bar">
                        {replyReopens(ticket.status) && <p>{copyText('support.resolved.reply.reopens.same.request')}</p>}
                        <Key variant="lime" aria-disabled={held || undefined} onClick={() => (held ? undefined : sendReply(ticket))}>
                          {copy.t('reviewReply')}
                        </Key>
                      </div>
                    </div>
                  ) : (
                    <div className="app-composer">
                      <div className="app-composer__bar">
                        <p>{copy.t('closedNote')}</p>
                        {canFollowUp(ticket.status) && (
                          <Key variant="grey" onClick={() => onFollowUp(ticket)}>
                            {copy.t('askFollowUp')}
                          </Key>
                        )}
                      </div>
                    </div>
                  )}
                </section>
              </Col>
              <Col span={4} stack="col">
                <Panel title={copy.t('detailsHeading')} testId="support-detail-head">
                  <Lines
                    lines={[
                      { label: copy.t('statusRow'), value: <RequestStatusWord row={ticket} /> },
                      { label: copy.t('reference'), value: <span lang="zxx">{ticketReference(ticket.id)}</span> },
                      {
                        label: copy.t('topic'),
                        value: copyText(`support.category.${ticket.category}` as 'support.category.account'),
                      },
                      { label: copy.t('started'), value: <span lang="zxx">{stamp(ticket.createdAt, timeZone)}</span> },
                      { label: copy.t('lastActivity'), value: <span lang="zxx">{stamp(ticket.updatedAt, timeZone)}</span> },
                      ...propertyRows(
                        properties.resource.status === 'ready' ? properties.resource.data : null,
                        copy.t,
                        properties.resource.status === 'failed',
                      ),
                    ]}
                  />
                </Panel>
                <SupportRequestActions
                  ticket={ticket}
                  action={action}
                  onChanged={() => {
                    detail.reload();
                    comments.reload();
                    onUpdated();
                  }}
                />
                <SupportReadAccess ticket={ticket} action={action} />
              </Col>
            </Grid>
          );
        }}
      </AppRead>
    </div>
  );
}
