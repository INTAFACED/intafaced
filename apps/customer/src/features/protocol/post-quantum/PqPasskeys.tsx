import { useMemo, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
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

/** A removed key reads as 32 zero bytes on the account. */
const REMOVED = `0x${'0'.repeat(64)}`;

/**
 * The account's two passkeys in the post-quantum room (J-wallet-27 #2, #8): each one that can approve, and each removed.
 * While both are on the account, either can be removed, approved on the signing page by the other one: a lost device's
 * passkey is taken off by the passkey still in hand. The account's keys as the chain reports them come back.
 */
export function PqPasskeys(props: {
  api: ApiClient;
  userId: string;
  account: ProtocolPqAccount;
  onAccount: (account: ProtocolPqAccount) => void;
  onRefusal: (r: Refusal | null) => void;
}) {
  const { api, userId, account, onAccount, onRefusal } = props;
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

  /** Remove: the account's prepared fields, then the signing page, where the other passkey approves them. */
  const remove = (which: Which) =>
    once(which, async () => {
      const prepared = await pq.passkeyRemovePrepare(which);
      if (!prepared.ok) return refused(prepared);
      const visit = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
      keepPasskeyTrip({ visit, userId, account: owner, remove: which, deadline: prepared.data.deadline });
      leaveTo(passkeyApprovalLink(window.location.origin, visit, passkeyApprovalFrom(prepared.data, account)));
    });

  /** Back from the signing page: the account checks the other passkey's signature and takes the key off. */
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
      <div data-pq-passkey-row={which}>
        <dt>{which === 'main' ? t('main') : t('backup')}</dt>
        <dd {...(gone ? { 'data-pq-removed': which } : { 'data-pq-approver': key })}>{gone ? t('passkeyRemoved') : t('canApprove')}</dd>
        {both ? (
          <dd>
            <Button aria-busy={busy === which || undefined} disabled={busy !== null} onClick={() => void remove(which)}>
              {t('removePasskey')}
            </Button>
          </dd>
        ) : null}
      </div>
    );
  };

  return (
    <section data-pq-passkeys aria-label={t('passkeys')}>
      <h2>{t('passkeys')}</h2>
      <dl className="lt-kv">
        {row('main', account.mainKey)}
        {row('backup', account.backupKey)}
      </dl>
      {both ? <p>{t('removeAbout')}</p> : null}
      {busy === 'removing' ? <p role="status">{t('removing')}</p> : null}
    </section>
  );
}
