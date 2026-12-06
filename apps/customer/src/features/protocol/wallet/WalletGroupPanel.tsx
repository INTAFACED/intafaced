import { useMemo } from 'react';
import { Button } from '@intafaced/ui/lit';
import { DataTable, EmptyState, Panel } from '../volt/parts';
import { usePreferences } from '../../../shared/preferences';
import type { ApiResult } from '../../../shared/api';
import { held, useResource } from '../../../shared/resource';
import { useApi } from '../../session';
import { createExplorerApi } from '../explorer/explorer-api';
import { WALLET_GROUP_ID, WALLET_SECTIONS } from '../routes';
import type { WalletGroup } from './address-book-api';
import { walletCopy } from './copy';
import { APP_CHAIN_ID, shortAddress } from './eip1193';
import { groupActivityRows, type GroupMemberRead } from './group-activity';
import { usePolled } from './use-polled';
import { bookMessage, useAddressBook, type BookFailure, type BookOutcome } from './useAddressBook';
import { localeDateTime } from '@intafaced/i18n/display';

type Read = { kind: 'opening' } | { kind: 'ready'; group: WalletGroup } | { kind: 'closed'; failure: BookFailure | null };

/**
 * One wallet group (D-portfolio-wallet-03): its wallets and their combined activity, read from our indexer for each
 * wallet of the group and merged newest first. A wallet whose activity could not be read is named, never left out
 * silently.
 */
export function WalletGroupPanel({ groupId }: { groupId: string }) {
  const { language } = usePreferences();
  const { t, renderedLocale } = walletCopy.forLocale(language);
  const { run, address } = useAddressBook();
  const valid = WALLET_GROUP_ID.test(groupId);
  const answer = useResource(
    async (): Promise<ApiResult<BookOutcome<WalletGroup>>> =>
      address && valid ? { ok: true, data: await run((api, session) => api.group(session, groupId)) } : held(),
    `wallet:group:${address ?? ''}:${groupId}:${valid}`,
  );
  // No wallet shows no group: what a disconnected wallet's group held never stays on screen.
  const result = answer.resource.status === 'ready' ? answer.resource.data : null;
  const read: Read = !address
    ? { kind: 'opening' }
    : !valid
      ? { kind: 'closed', failure: null }
      : !result
        ? { kind: 'opening' }
        : result.ok
          ? { kind: 'ready', group: result.data }
          : { kind: 'closed', failure: result };

  const group = read.kind === 'ready' ? read.group : null;
  const transport = useApi();
  const explorer = useMemo(() => createExplorerApi(transport), [transport]);
  const nameOf = (member: WalletGroup['members'][number]) =>
    member.self ? t('groupThisWallet') : (member.label ?? shortAddress(member.address));
  const members = group?.members ?? [];
  const membersKey = members.map((member) => member.address.toLowerCase()).join(',');
  const feed = usePolled(
    async (signal): Promise<ApiResult<{ reads: GroupMemberRead[]; refused: { name: string; message: string }[] }> | null> => {
      if (members.length === 0) return null;
      const answers = await Promise.all(members.map((member) => explorer.addressTxs(APP_CHAIN_ID, member.address, signal)));
      const reads: GroupMemberRead[] = [];
      const refused: { name: string; message: string }[] = [];
      answers.forEach((answer, i) => {
        const member = members[i]!;
        if (answer.ok) reads.push({ address: member.address, name: nameOf(member), rows: answer.data.rows });
        else refused.push({ name: nameOf(member), message: answer.message });
      });
      return { ok: true, data: { reads, refused } };
    },
    `group-activity:${groupId}:${membersKey}`,
    3000,
  );
  const activity = feed.data
    ? groupActivityRows(feed.data.reads, {
        sent: (wallet) => t('groupActivitySent', { wallet }),
        received: (wallet) => t('groupActivityReceived', { wallet }),
        call: t('groupActivityCall'),
        rawUnits: (amount) => t('groupActivityRawUnits', { amount }),
      })
    : [];
  const when = (seconds: number) => localeDateTime(new Date(seconds * 1000), { dateStyle: 'medium', timeStyle: 'medium' }, renderedLocale);
  return (
    <>
      <Panel title={group ? group.name : t('groupTitle')}>
        <p className="lt-hint">
          <a href={WALLET_SECTIONS.addressBook}>{t('groupBack')}</a>
        </p>
        {!address && <p className="lt-hint">{t('needsWallet')}</p>}
        {address && read.kind === 'opening' && <p role="status">{t('bookLoading')}</p>}
        {address && read.kind === 'closed' && (
          <>
            <p role="alert">{read.failure ? bookMessage(t, read.failure) : t('groupMissing')}</p>
            {valid && (
              <Button tone="secondary" onClick={answer.reload}>
                {t('bookSignIn')}
              </Button>
            )}
          </>
        )}
        <DataTable label={t('groupMembers')} headers={[t('hdr_label'), t('hdr_address')]}>
          {group && group.members.length > 0 ? (
            group.members.map((member) => (
              <tr key={member.address}>
                <td>{member.self ? t('groupThisWallet') : (member.label ?? '')}</td>
                <td className="lt-mono">{member.address}</td>
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={2}>
                <EmptyState title={group ? t('groupNoMembers') : address ? t('bookLoading') : t('needsWallet')} />
              </td>
            </tr>
          )}
        </DataTable>
      </Panel>
      <Panel title={t('groupActivity')}>
        {feed.data?.refused.map((refusal) => (
          <p role="alert" key={refusal.name}>
            {t('groupActivityRefused', { wallet: refusal.name, message: refusal.message })}
          </p>
        ))}
        <DataTable label={t('groupActivity')} headers={[t('hdr_time'), t('hdr_members'), t('hdr_event'), t('hdr_status'), t('hdr_tx')]}>
          {activity.length > 0 ? (
            activity.map((row) => (
              <tr key={row.hash} data-status={row.status}>
                <td>{when(row.time)}</td>
                <td>{row.wallets.join(', ')}</td>
                <td>{row.what}</td>
                <td>{row.status === 'confirmed' ? t('groupActivityConfirmed') : t('groupActivityFailed')}</td>
                <td className="lt-mono">
                  <a href={`/chain/tx/${row.hash}`}>{shortAddress(row.hash)}</a>
                </td>
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={5}>
                <EmptyState title={group && !feed.data ? t('groupActivityReading') : t('groupActivityEmpty')} />
              </td>
            </tr>
          )}
        </DataTable>
      </Panel>
    </>
  );
}
