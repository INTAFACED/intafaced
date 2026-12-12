import { useMemo, useState, type ReactNode } from 'react';
import { Door, Icon, Panel, PLine, Row, Rows, Sheet, StatusWord } from '@intafaced/ui/app';
import type { Refusal } from '@intafaced/ui/lit/templates';
import type { ProtocolPqAccount } from '@intafaced/contracts/protocol-pq-account';
import { leaveTo, navigate } from '../../../app/location';
import type { ApiClient, ApiResult } from '../../../shared/api';
import { useWhenSet } from '../../../shared/outside';
import { signedBack } from './pq-approval';
import { dropPasskeyTrip, keepPasskeyTrip, passkeyApprovalFrom, passkeyApprovalLink, readPasskeyTrip } from './pq-passkey-approval';
import { createPostQuantumApi } from './post-quantum-api';
import { postQuantumCopy } from './post-quantum-copy';
import { POST_QUANTUM_PATH } from './signing-link';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type Which = 'main' | 'backup';

const REMOVED = `0x${'0'.repeat(64)}`;

export function PqPasskeys(props: {
  api: ApiClient;
  userId: string;
  account: ProtocolPqAccount;
  details: ReactNode;
  sheetRefusal?: ReactNode;
  onAccount: (account: ProtocolPqAccount) => void;
  onRefusal: (r: Refusal | null) => void;
}) {
  const { api, userId, account, details, sheetRefusal, onAccount, onRefusal } = props;
  const [open, setOpen] = useState<Which | null>(null);
  const { t } = postQuantumCopy.useCopy();
  const owner = account.address.toLowerCase();
  const pq = useMemo(() => createPostQuantumApi(api), [api]);
  const [busy, setBusy] = useState<string | null>(null);
  const [back] = useState(() => {
    const trip = readPasskeyTrip();
    const signed = trip && trip.userId === userId && trip.account === owner ? signedBack(window.location.hash, trip.visit) : null;
    return trip && signed ? { trip, signed } : null;
  });
  const both = account.mainKey !== REMOVED && account.backupKey !== REMOVED;
  const count = [account.mainKey, account.backupKey].filter((k) => k !== REMOVED).length;

  const refused = (failure: Failed) =>
    onRefusal({
      variant: 'refused',
      title: t('removeRefusedTitle'),
      body: failure.message && failure.code ? failure.message : t('otherBody'),
      ...(failure.code ? { reference: failure.code } : {}),
    });

  async function once(what: string, work: () => Promise<void>) {
    setBusy(what);
    onRefusal(null);
    await work().catch(() => onRefusal({ variant: 'unreachable', title: t('otherTitle'), body: t('otherBody') }));
    setBusy(null);
  }

  const remove = (which: Which) =>
    once(which, async () => {
      const prepared = await pq.passkeyRemovePrepare(which);
      if (!prepared.ok) return refused(prepared);
      const visit = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
      keepPasskeyTrip({ visit, userId, account: owner, remove: which, deadline: prepared.data.deadline });
      leaveTo(passkeyApprovalLink(window.location.origin, visit, passkeyApprovalFrom(prepared.data, account)));
    });

  useWhenSet(back, ({ trip, signed }) => {
    navigate(POST_QUANTUM_PATH, true);
    void once('removing', async () => {
      const sent = await pq.passkeyRemoveSend({ remove: trip.remove, deadline: trip.deadline, ...signed });
      dropPasskeyTrip();
      if (!sent.ok) return refused(sent);
      onAccount(sent.data);
    });
  });

  const row = (which: Which, key: string) => {
    const gone = key === REMOVED;
    return (
      <li data-pq-passkey-row={which}>
        <Row
          lead={<Icon name="finger" small />}
          name={which === 'main' ? t('main') : t('backup')}
          sub={
            <span {...(gone ? { 'data-pq-removed': which } : { 'data-pq-approver': key })}>
              {gone ? t('passkeyRemoved') : t('canApprove')}
            </span>
          }
          value={gone ? undefined : <StatusWord tone="done">{t('active')}</StatusWord>}
          label={which === 'main' ? t('main') : t('backup')}
          onPress={() => setOpen(which)}
          chevron
        />
      </li>
    );
  };

  return (
    <div data-pq-passkeys>
      <Panel
        title={t('canApproveTitle')}
        action={<span className="app-label">{count === 1 ? t('passkeyCountOne') : t('passkeyCountTwo')}</span>}
      >
        <Rows>
          {row('main', account.mainKey)}
          {row('backup', account.backupKey)}
        </Rows>
        {busy === 'removing' ? (
          <p role="status" className="app-pline">
            {t('removing')}
          </p>
        ) : null}
      </Panel>
      {open ? (
        <Sheet title={open === 'main' ? t('main') : t('backup')} onClose={() => setOpen(null)} test={false}>
          {sheetRefusal}
          {both ? (
            <>
              <PLine>{t('removeAbout')}</PLine>
              <div>
                <Door disabled={busy !== null} onPress={() => void remove(open)}>
                  {t('removePasskey')}
                </Door>
              </div>
            </>
          ) : null}
          {details}
        </Sheet>
      ) : null}
    </div>
  );
}
