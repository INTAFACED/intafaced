import { useMemo, useState, type ReactNode } from 'react';
import { Icon, Panel, PLine, Row, Rows, Sheet, Skel, StatusWord, TextField } from '@intafaced/ui/app';
import type { Refusal } from '@intafaced/ui/lit/templates';
import type { ProtocolPqAccount, ProtocolPqWithdrawalAddresses } from '@intafaced/contracts/protocol-pq-account';
import { leaveTo, navigate } from '../../../app/location';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { useWhenSet } from '../../../shared/outside';
import type { Resource } from '../../../shared/resource';
import { useNow } from '../../../shared/use-now';
import { addressApprovalFrom, addressApprovalLink, LIVE_ADDRESS_DELAY_SECONDS } from './pq-address-approval';
import { dropAddressTrip, keepAddressTrip, readAddressTrip } from './pq-address-trip';
import { signedBack } from './pq-approval';
import { createPostQuantumApi } from './post-quantum-api';
import { postQuantumCopy, waitText } from './post-quantum-copy';
import { PressKey, Unread, when } from './pq-parts';
import { POST_QUANTUM_PATH } from './signing-link';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const TICK_MS = 5_000;

type List = { resource: Resource<ProtocolPqWithdrawalAddresses | null>; reload: () => void };
const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;

export function PqAddresses(props: {
  api: ApiClient;
  userId: string;
  account: ProtocolPqAccount;
  list: List;
  sheetRefusal?: ReactNode;
  adding: boolean;
  onAdd: () => void;
  onClose: () => void;
  onChanged: () => void;
  onRefusal: (r: Refusal | null) => void;
}) {
  const { api, userId, account, list, sheetRefusal, adding, onAdd, onClose, onChanged, onRefusal } = props;
  const { t } = postQuantumCopy.useCopy();
  const owner = account.address.toLowerCase();
  const pq = useMemo(() => createPostQuantumApi(api), [api]);
  const now = useNow(TICK_MS);
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [back] = useState(() => {
    const trip = readAddressTrip();
    const signed = trip && trip.userId === userId && trip.account === owner ? signedBack(window.location.hash, trip.visit) : null;
    return trip && signed ? { trip, signed } : null;
  });

  const refused = (title: string, failure: Failed) =>
    onRefusal({
      variant: 'refused',
      title,
      body: failure.message && failure.code ? failure.message : t('otherBody'),
      ...(failure.code ? { reference: failure.code } : {}),
    });

  async function once(what: string, work: () => Promise<void>) {
    setBusy(what);
    onRefusal(null);
    await work().catch(() => onRefusal({ variant: 'unreachable', title: t('otherTitle'), body: t('otherBody') }));
    setBusy(null);
  }

  const ask = (action: 'add' | 'cancel', address: string) =>
    once(`${action}:${address.toLowerCase()}`, async () => {
      const title = action === 'add' ? t('addressRefusedTitle') : t('cancelAddressRefusedTitle');
      if (!ADDRESS.test(address)) return onRefusal({ variant: 'refused', title: t('addressBadTitle'), body: t('addressBadBody') });
      const prepared = await pq.withdrawalAddressPrepare(action, address);
      if (!prepared.ok) return refused(title, prepared);
      const visit = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
      keepAddressTrip({ visit, userId, account: owner, action, to: prepared.data.to, deadline: prepared.data.deadline });
      leaveTo(addressApprovalLink(window.location.origin, visit, addressApprovalFrom(prepared.data, account)));
    });

  useWhenSet(back, ({ trip, signed }) => {
    navigate(POST_QUANTUM_PATH, true);
    void once('approving', async () => {
      const sent = await pq.withdrawalAddressSend({ action: trip.action, to: trip.to, deadline: trip.deadline, ...signed });
      dropAddressTrip();
      if (!sent.ok) return refused(trip.action === 'add' ? t('addressRefusedTitle') : t('cancelAddressRefusedTitle'), sent);
      if (trip.action === 'add') setTo('');
      onChanged();
    });
  });

  const read = list.resource.status === 'ready' ? list.resource.data : null;
  const wait = read ? waitText(read.delaySeconds, t) : '';
  return (
    <div data-pq-addresses>
      <Panel
        title={t('addressesTitle')}
        action={
          <button type="button" className="app-link" onClick={onAdd}>
            <Icon name="plus" small />
            {t('addAnAddress')}
          </button>
        }
      >
        {busy === 'approving' ? (
          <p role="status" className="app-pline">
            {t('addressApproving')}
          </p>
        ) : null}
        {list.resource.status === 'loading' ? <Skel rows={1} label={t('reading')} /> : null}
        {list.resource.status === 'failed' ? (
          <div data-pq-addresses-unread>
            <Unread name={t('addressesUnread')} onRetry={list.reload} />
          </div>
        ) : null}
        {read && read.addresses.length === 0 ? <PLine>{t('addressesNone')}</PLine> : null}
        {read && read.addresses.length > 0 ? (
          <Rows>
            {read.addresses.map(({ address, usableAt }) => {
              const at = new Date(Number(usableAt) * 1000);
              const waiting = at.getTime() > now;
              const usable = <span data-pq-usable-at={at.toISOString()}>{when(at)}</span>;
              return (
                <li key={address} data-pq-withdrawal-address={address.toLowerCase()}>
                  <Row
                    lead={<Icon name="wallet" small />}
                    name={
                      <code className="app-addr" title={address}>
                        {short(address)}
                      </code>
                    }
                    sub={
                      <>
                        {waiting ? t('usableFrom') : t('usableSinceWord')} {usable}
                        {waiting ? ' · ' : null}
                        {waiting ? (
                          <button
                            type="button"
                            className="app-link"
                            aria-disabled={busy !== null || undefined}
                            aria-busy={busy === `cancel:${address.toLowerCase()}` || undefined}
                            onClick={busy !== null ? undefined : () => void ask('cancel', address)}
                          >
                            {t('cancelAddress')}
                          </button>
                        ) : null}
                      </>
                    }
                    value={
                      <span data-pq-address-status={waiting ? 'waiting' : 'usable'}>
                        <StatusWord tone={waiting ? 'waiting' : 'done'}>{waiting ? t('addressWaiting') : t('addressUsable')}</StatusWord>
                      </span>
                    }
                  />
                </li>
              );
            })}
          </Rows>
        ) : null}
        {read ? <PLine top>{t('addressesWait', { wait })}</PLine> : null}
        {read && Number(read.delaySeconds) < LIVE_ADDRESS_DELAY_SECONDS ? (
          <p className="app-pline" data-pq-test-wait>
            {t('addressesTestWait', { wait })}
          </p>
        ) : null}
      </Panel>
      {adding ? (
        <Sheet title={t('addAddressTitle')} onClose={onClose}>
          {read ? <PLine>{t('addressesAbout', { wait })}</PLine> : null}
          {sheetRefusal}
          <div className="app-optrow">
            <TextField
              label={t('newAddress')}
              value={to}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setTo(e.target.value.trim())}
            />
            <div>
              <PressKey lime wide off={busy !== null} busy={busy?.startsWith('add:')} onPress={() => void ask('add', to)}>
                {t('addAddress')}
              </PressKey>
            </div>
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}
