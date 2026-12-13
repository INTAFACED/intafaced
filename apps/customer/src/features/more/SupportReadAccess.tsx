import { useState } from 'react';
import { ChooseField, Key, Note, Panel, StatusWord } from '@intafaced/ui/app';
import { SUPPORT_GRANT_READ, SUPPORT_READ_ACCESS, type SupportReadGrant } from '@intafaced/contracts/support-read-grants';
import { usePreferences } from '../../shared/preferences';
import { useResource } from '../../shared/resource';
import { stamp } from '../../shared/time';
import { useApi, useSession } from '../session';
import { deskCopy } from './support-desk-copy';
import { ticketReference } from './support-desk';
import { plainSupportResult } from './support-refusal';
import type { Ticket } from './support-schemas';
import { KitDetails, type KitAction } from './volt-action';
import { KitRead } from './volt-parts';

const READ_GRANT_LENGTHS = [
  ['900', 'readAccessLength900'],
  ['3600', 'readAccessLength3600'],
  ['86400', 'readAccessLength86400'],
  ['604800', 'readAccessLength604800'],
] as const;

const KIND_KEY = { balance: 'readAccessKindBalance', destination: 'readAccessKindDestination', fills: 'readAccessKindFills' } as const;

const grantState = (grant: SupportReadGrant | null): 'none' | 'active' | 'ended' => (!grant ? 'none' : grant.active ? 'active' : 'ended');

export function SupportReadAccess({ ticket, action }: { ticket: Ticket; action: KitAction }) {
  const copy = deskCopy.useCopy();
  const api = useApi(),
    { userId } = useSession(),
    { timeZone } = usePreferences();
  const id = ticket.id;
  const [length, setLength] = useState<string>(READ_GRANT_LENGTHS[0][0]);
  const access = useResource(
    (signal) => api.call(SUPPORT_READ_ACCESS, { ticketId: id }, { signal, accept: (row) => row.ticketId === id }),
    `support-read-access:${userId}:${id}`,
  );
  const lengthKey = READ_GRANT_LENGTHS.find(([seconds]) => seconds === length)?.[1] ?? READ_GRANT_LENGTHS[0][1];
  const open = ticket.status !== 'closed';
  return (
    <Panel
      title={copy.t('readAccessHeading')}
      testId="support-read-access"
      action={
        <Key variant="quiet" onClick={access.reload}>
          {copy.t('readAccessRefresh')}
        </Key>
      }
    >
      <div className="app-panel__body">
        <p className="app-field__hint">{copy.t('readAccessIntro')}</p>
        <KitRead resource={access.resource} retry={access.reload}>
          {(row) => {
            const state = grantState(row.grant);
            return (
              <>
                <p data-testid="support-read-grant" data-state={state} data-expires-at={row.grant?.expiresAt ?? ''}>
                  <StatusWord tone={state === 'active' ? 'live' : 'plain'}>
                    {copy.t(state === 'active' ? 'readAccessOn' : 'readAccessOff')}
                  </StatusWord>{' '}
                  {row.grant
                    ? copy.t(state === 'active' ? 'readAccessActive' : 'readAccessEnded', {
                        until: stamp(row.grant.expiresAt, timeZone, Date.now(), true),
                      })
                    : copy.t('readAccessNone')}
                </p>
                <h3 className="app-subhead">{copy.t('readAccessReadsHeading')}</h3>
                {row.reads.length === 0 ? (
                  <Note name={copy.t('readAccessNoReads')} sub={copy.t('readAccessNoReadsBody')} />
                ) : (
                  <dl className="app-lines" aria-label={copy.t('readAccessReadsHeading')}>
                    {row.reads.map((read, index) => (
                      <div key={`${read.readAt}:${index}`} data-testid="support-read-row" data-kind={read.kind} data-read-by={read.readBy}>
                        <dt>{copy.t(KIND_KEY[read.kind])}</dt>
                        <dd>
                          {copy.t('readAccessAgent')} <span lang="zxx">{read.readBy}</span> ·{' '}
                          <time dateTime={read.readAt} lang="zxx">
                            {stamp(read.readAt, timeZone, Date.now(), true)}
                          </time>
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </>
            );
          }}
        </KitRead>
        {open ? (
          <div className="app-fields">
            <ChooseField
              label={copy.t('readAccessLength')}
              value={length}
              onChange={setLength}
              options={READ_GRANT_LENGTHS.map(([value, key]) => ({ value, label: copy.t(key) }))}
              hint={copy.t('readAccessReplaces')}
            />
            <Key
              variant="grey"
              aria-disabled={action.disabled || undefined}
              onClick={() =>
                !action.disabled &&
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
                })
              }
            >
              {copy.t('readAccessReview')}
            </Key>
          </div>
        ) : (
          <p className="app-field__hint">{copy.t('readAccessClosed')}</p>
        )}
      </div>
    </Panel>
  );
}
