import { useState } from 'react';
import { ChooseField, Fields, Key, Panel } from '@intafaced/ui/app';
import { SUPPORT_GRANT_READ, type SupportReadAccess as ReadAccess, type SupportReadGrant } from '@intafaced/contracts/support-read-grants';
import { usePreferences } from '../../shared/preferences';
import type { Resource } from '../../shared/resource';
import { useApi } from '../session';
import { AppRead } from './agents-room/app-parts';
import { deskCopy } from './support-desk-copy';
import { ticketReference } from './support-desk';
import { plainSupportResult } from './support-refusal';
import type { Ticket } from './support-schemas';
import type { SupportNames } from './SupportThread';
import { whenWords } from './support-when';
import { KitDetails, useKitAction } from './volt-action';

const READ_GRANT_LENGTHS = [
  ['900', 'readAccessLength900'],
  ['3600', 'readAccessLength3600'],
  ['86400', 'readAccessLength86400'],
  ['604800', 'readAccessLength604800'],
] as const;

const KIND_KEY = { balance: 'readAccessKindBalance', destination: 'readAccessKindDestination', fills: 'readAccessKindFills' } as const;

const grantState = (grant: SupportReadGrant | null): 'none' | 'active' | 'ended' => (!grant ? 'none' : grant.active ? 'active' : 'ended');

export function SupportReadAccess({
  ticket,
  access,
  names,
}: {
  ticket: Ticket;
  access: { resource: Resource<ReadAccess>; reload: () => void };
  names: SupportNames;
}) {
  const copy = deskCopy.useCopy();
  const api = useApi(),
    { timeZone } = usePreferences();
  const id = ticket.id;
  const action = useKitAction('support-read');
  const [length, setLength] = useState<string>('3600');
  const lengthKey = READ_GRANT_LENGTHS.find(([seconds]) => seconds === length)?.[1] ?? READ_GRANT_LENGTHS[1][1];
  const allow = () => {
    if (action.disabled) return;
    action.stage({
      title: () => deskCopy.t('readAccessTitle'),
      reference: id,
      confirm: () => deskCopy.t('readAccessConfirm'),
      success: () => deskCopy.t('readAccessDone'),
      content: () => (
        <KitDetails
          items={[
            [deskCopy.t('reference'), <span lang="zxx">{ticketReference(id)}</span>],
            [deskCopy.t('subjectField'), <span lang="und">{ticket.subject}</span>],
            [deskCopy.t('readAccessLength'), deskCopy.t(lengthKey)],
          ]}
        />
      ),
      run: async () =>
        plainSupportResult(
          await api.call(
            SUPPORT_GRANT_READ,
            { ticketId: id, seconds: Number(length) },
            { accept: (grant) => grant.ticketId === id && grant.active },
          ),
          { 'support.ticket_closed': 'refuseGrantClosed' },
        ),
      done: access.reload,
    });
  };
  return (
    <Panel title={copy.t('readAccessHeading')} testId="support-read-access">
      <div className="app-panel__body">
        <p className="app-label app-t2">{copy.t('readAccessIntro')}</p>
        {ticket.status === 'closed' ? (
          <p className="app-label app-t2">{copy.t('readAccessClosed')}</p>
        ) : (
          <Fields two>
            <ChooseField
              label={copy.t('readAccessLength')}
              value={length}
              onChange={setLength}
              options={READ_GRANT_LENGTHS.map(([value, key]) => ({ value, label: copy.t(key) }))}
              chevron
            />
            <div className="app-field">
              <span className="app-field__k" aria-hidden="true">
                {'\u00a0'}
              </span>
              <Key variant="grey" aria-disabled={action.disabled || undefined} onClick={allow}>
                {copy.t('readAccessConfirm')}
              </Key>
            </div>
          </Fields>
        )}
        <AppRead resource={access.resource} retry={access.reload} rows={1}>
          {(row) => {
            const state = grantState(row.grant);
            const until = row.grant ? whenWords(row.grant.expiresAt, timeZone) : '';
            const unread = row.reads.length === 0;
            return (
              <div className="app-reads">
                <p
                  className="app-label app-t2"
                  role="status"
                  data-testid="support-read-grant"
                  data-state={state}
                  data-expires-at={row.grant?.expiresAt ?? ''}
                >
                  {state === 'active' && `${copy.t('readAccessActive', { until })} `}
                  {state === 'ended' && `${copy.t('readAccessEnded', { until })} `}
                  {unread && copy.t(state === 'active' ? 'readAccessNoReadsYet' : 'readAccessNoReads')}
                </p>
                {!unread && (
                  <dl className="app-lines" aria-label={copy.t('readAccessReadsHeading')}>
                    {row.reads.map((read, index) => (
                      <div key={`${read.readAt}:${index}`} data-testid="support-read-row" data-kind={read.kind} data-read-by={read.readBy}>
                        <dt>{copy.t(KIND_KEY[read.kind])}</dt>
                        <dd>
                          <span>
                            <span lang="zxx">{names.get(read.readBy) ?? `${copy.t('readAccessAgent')} ${read.readBy}`}</span> ·{' '}
                            <time dateTime={read.readAt} lang="zxx">
                              {whenWords(read.readAt, timeZone)}
                            </time>
                          </span>
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </div>
            );
          }}
        </AppRead>
        {!(action.result?.ok && !action.disabled) && action.feedback}
        {action.dialog}
      </div>
    </Panel>
  );
}
