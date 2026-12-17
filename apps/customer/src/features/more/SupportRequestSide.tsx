import { useState } from 'react';
import { DeadEnd, Icon, Key, Lines, Note, Panel, PanelLink, Row, Rows, SheetWord, StatusWord, type Line } from '@intafaced/ui/app';
import '@intafaced/ui/app/parts-tools.css';
import { SUPPORT_SEARCH_KB } from '@intafaced/contracts/support-customer-procedures';
import { usePreferences } from '../../shared/preferences';
import { useResource, type Resource } from '../../shared/resource';
import { isHiddenPath } from '../../app/feature-registry';
import { helpHref, kbArticleText } from '../public';
import { useApi, useSession } from '../session';
import { AgentSheet, AppRead } from './agents-room/app-parts';
import { closeRequest } from './support-calls';
import { categoryLabel } from './support-category';
import { deskCopy } from './support-desk-copy';
import {
  canReply,
  customerStatus,
  HIDDEN_FEATURE_ARTICLES,
  newestFirst,
  supportNewHref,
  supportRequestHref,
  SUPPORT_TICKETS_HREF,
  ticketReference,
} from './support-desk';
import type { KbArticle, MyTicketProperties, Ticket } from './support-schemas';
import { SupportEvents } from './SupportEvents';
import { whenShort, whenWords } from './support-when';
import { KitDetails, type KitAction } from './volt-action';

const CUSTOMER_KEY = { awaiting_reply: 'customerAwaiting', open: 'customerOpen', solved: 'customerSolved' } as const;
const CUSTOMER_WORD = { awaiting_reply: 'waiting', open: 'plain', solved: 'done' } as const;
const STATUS_HELP_KEY = {
  open: 'statusOpenHelp',
  pending: 'statusPendingHelp',
  on_hold: 'statusOnHoldHelp',
  resolved: 'statusResolvedHelp',
  closed: 'statusClosedHelp',
} as const;

export function RequestStatusWord({ row, tested = false }: { row: Pick<Ticket, 'status' | 'customerStatus'>; tested?: boolean }) {
  const copy = deskCopy.useCopy();
  const shown = customerStatus(row);
  return (
    <span data-testid={tested ? 'support-status' : undefined} data-status={shown}>
      <StatusWord tone={CUSTOMER_WORD[shown]}>{copy.t(CUSTOMER_KEY[shown])}</StatusWord>
    </span>
  );
}

export const RequestReference = ({ id }: { id: string }) => (
  <span className="app-mono" lang="zxx">
    {ticketReference(id)}
  </span>
);

type Properties = Resource<MyTicketProperties>;
export function typeWords(properties: Properties): string | null {
  if (properties.status !== 'ready' || properties.data.status !== 'ok' || !properties.data.ticketType) return null;
  const { value } = properties.data.ticketType;
  return value ? deskCopy.t(`type_${value}`) : null;
}
function propertyLine(properties: Properties, what: 'priority' | 'ticketType'): string {
  if (properties.status === 'loading') return '…';
  if (properties.status === 'failed') return deskCopy.t('propertiesUnread');
  if (properties.data.status !== 'ok') return deskCopy.t('propertiesUnset');
  if (what === 'ticketType') return typeWords(properties) ?? deskCopy.t('propertyNone');
  const value = properties.data.priority?.value;
  return value ? deskCopy.t(`priority_${value}`) : deskCopy.t('propertyNone');
}

export function RequestDetails({
  ticket,
  properties,
  action,
  onRefresh,
}: {
  ticket: Ticket;
  properties: Properties;
  action: KitAction;
  onRefresh: () => void;
}) {
  const copy = deskCopy.useCopy();
  const { timeZone } = usePreferences();
  const [open, setOpen] = useState(false);
  const lines: Line[] = [
    {
      label: copy.t('statusRow'),
      value: (
        <SheetWord onPress={() => setOpen(true)}>
          <RequestStatusWord row={ticket} />
        </SheetWord>
      ),
    },
    { label: copy.t('reference'), value: <RequestReference id={ticket.id} /> },
    { label: copy.t('typeRow'), value: propertyLine(properties, 'ticketType') },
    { label: copy.t('topic'), value: categoryLabel(ticket.category) },
    { label: copy.t('started'), value: <span lang="zxx">{whenWords(ticket.createdAt, timeZone)}</span> },
  ];
  return (
    <Panel surface="ledger" title={copy.t('detailsHeading')} testId="support-detail-head">
      <Lines lines={lines} />
      {open && (
        <AboutRequest
          ticket={ticket}
          priority={propertyLine(properties, 'priority')}
          action={action}
          onRefresh={onRefresh}
          onClose={() => setOpen(false)}
        />
      )}
    </Panel>
  );
}

function AboutRequest({
  ticket,
  priority,
  action,
  onRefresh,
  onClose,
}: {
  ticket: Ticket;
  priority: string;
  action: KitAction;
  onRefresh: () => void;
  onClose: () => void;
}) {
  const copy = deskCopy.useCopy();
  const api = useApi(),
    { userId } = useSession(),
    { timeZone } = usePreferences();
  const { id } = ticket;
  const close = () => {
    if (action.disabled) return;
    onClose();
    action.stage({
      title: () => deskCopy.t('closeTitle'),
      reference: id,
      confirm: () => deskCopy.t('closeConfirm'),
      success: () => deskCopy.t('closeDone'),
      content: () => (
        <KitDetails
          items={[
            [deskCopy.t('reference'), <span lang="zxx">{ticketReference(id)}</span>],
            [deskCopy.t('subjectField'), <span lang="und">{ticket.subject}</span>],
          ]}
        />
      ),
      run: () => closeRequest(api, { ticketId: id, userId, clientRequestId: `close:${id}` }),
      done: onRefresh,
    });
  };
  return (
    <AgentSheet
      title={copy.t('aboutTitle')}
      onClose={onClose}
      foot={
        <>
          {canReply(ticket.status) && (
            <Key variant="grey" aria-disabled={action.disabled || undefined} onClick={close}>
              {copy.t('closeLabel')}
            </Key>
          )}
          <Key variant="grey" onClick={onRefresh}>
            {copy.t('refresh')}
          </Key>
        </>
      }
    >
      <p>{copy.t(STATUS_HELP_KEY[ticket.status])}</p>
      {ticket.status === 'resolved' && <p className="app-t2">{copy.t('solvedThanks')}</p>}
      <div className="app-box">
        <Lines
          lines={[
            { label: copy.t('priorityRow'), value: priority },
            { label: copy.t('lastActivity'), value: <span lang="zxx">{whenWords(ticket.updatedAt, timeZone)}</span> },
          ]}
        />
      </div>
      {canReply(ticket.status) && (
        <p className="app-label app-t2">
          {copy.t('closeHelp')} {copy.t('replyHint')}
        </p>
      )}
      <SupportEvents ticketId={ticket.id} ticketUpdatedAt={ticket.updatedAt} />
    </AgentSheet>
  );
}

const SHOWN = 5;
export type MyRequests = { resource: Resource<Ticket[]>; reload: () => void };

export function MyRequestsPanel({ mine, canStart = true }: { mine: MyRequests; canStart?: boolean }) {
  const copy = deskCopy.useCopy();
  const { timeZone } = usePreferences();
  return (
    <Panel
      surface="ledger"
      title={copy.t('pageMyRequests')}
      action={
        canStart && (
          <PanelLink plain href={supportNewHref()}>
            {copy.t('pageNewRequest')}
          </PanelLink>
        )
      }
    >
      <AppRead resource={mine.resource} retry={mine.reload}>
        {(rows) =>
          rows.length === 0 ? (
            <Note name={copy.t('noRequestsTitle')} />
          ) : (
            <Rows label={copy.t('pageMyRequests')}>
              {newestFirst(rows)
                .slice(0, SHOWN)
                .map((row) => (
                  <li key={row.id}>
                    <Row
                      name={<span lang="und">{row.subject}</span>}
                      sub={<span lang="zxx">{whenShort(row.updatedAt, timeZone)}</span>}
                      trailing={<RequestStatusWord row={row} />}
                      href={supportRequestHref(row.id)}
                      chevron
                    />
                  </li>
                ))}
              {rows.length > SHOWN && (
                <li>
                  <Row name={copy.t('allRequests', { count: rows.length })} href={SUPPORT_TICKETS_HREF} size="one" chevron />
                </li>
              )}
            </Rows>
          )
        }
      </AppRead>
    </Panel>
  );
}

const ARTICLE_FOR: Readonly<Partial<Record<Ticket['category'], string>>> = {
  account: 'kb-account-access',
  trading: 'kb-orders-status',
  deposit_withdraw: 'kb-deposit-withdraw-honest',
  phishing: 'kb-security-basics',
};
const ANSWERED = ['kb-deposit-withdraw-honest', 'kb-orders-status', 'kb-account-access'];
const WORDS_A_MINUTE = 200;

export function useArticles() {
  const api = useApi();
  return useResource((signal) => api.call(SUPPORT_SEARCH_KB, { q: '', limit: 50 }, { signal }), 'kb:');
}

const shownArticles = (rows: readonly KbArticle[]): KbArticle[] =>
  rows.filter((row) => row.published !== false && !(isHiddenPath('/uc/recharge') && HIDDEN_FEATURE_ARTICLES.has(row.id)));

export function solvedArticleHref(ticket: Ticket, articles: Resource<KbArticle[]>): string | null {
  if (customerStatus(ticket) !== 'solved' || articles.status !== 'ready') return null;
  const row = shownArticles(articles.data).find(({ id }) => id === ARTICLE_FOR[ticket.category]);
  return row ? helpHref(row.id, row.version) : null;
}

export function AnsweredPanel() {
  const copy = deskCopy.useCopy();
  const articles = useArticles();
  return (
    <Panel surface="ledger" title={copy.t('answeredHeading')}>
      <AppRead resource={articles.resource} retry={articles.reload}>
        {(rows) => {
          const at = (id: string) => (ANSWERED.includes(id) ? ANSWERED.indexOf(id) : ANSWERED.length);
          const picked = shownArticles(rows)
            .sort((a, b) => at(a.id) - at(b.id))
            .slice(0, 3);
          if (picked.length === 0) return <Note name={copy.t('noPublishedTitle')} />;
          return (
            <Rows label={copy.t('answeredHeading')}>
              {picked.map((row) => {
                const { title, body, titleLanguage } = kbArticleText(row);
                const minutes = Math.max(1, Math.ceil((body ?? '').split(/\s+/).length / WORDS_A_MINUTE));
                return (
                  <li key={row.id}>
                    <Row
                      lead={<Icon name="book" small />}
                      name={<span lang={titleLanguage ?? 'und'}>{title ?? row.id}</span>}
                      sub={copy.t('readMinutes', { count: minutes })}
                      href={helpHref(row.id, row.version)}
                      chevron
                    />
                  </li>
                );
              })}
            </Rows>
          );
        }}
      </AppRead>
    </Panel>
  );
}

export function NoRequestsYet() {
  const copy = deskCopy.useCopy();
  return (
    <Panel title={copy.t('pageMyRequests')}>
      <DeadEnd
        title={copy.t('noRequestsTitle')}
        icon="chat"
        headingLevel={3}
        keys={
          <Key variant="lime" href={supportNewHref()}>
            {copy.t('startRequest')}
          </Key>
        }
      >
        <p>{copy.t('noRequestsBody')}</p>
      </DeadEnd>
    </Panel>
  );
}
