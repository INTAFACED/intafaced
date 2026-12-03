import { useState } from 'react';
import type { ReceivingWallet as Wallet } from '@intafaced/contracts/merchant-receiving-wallet';
import { Button, Field } from '@intafaced/ui/lit';
import { useResource } from '../../../../shared/resource';
import { DestinationConfirm } from '../access/DestinationConfirm';
import type { DestinationProof } from '../access/destination-step-up';
import { useOptionalMerchantAccess } from '../access/MerchantAccess';
import type { PortalApi } from '../api';
import { imageRequestId } from '../catalog/model';
import { DateTime } from '../ui/DateTime';
import { Gate, Section } from '../volt/parts';
import { useMayChangeLook } from './CheckoutLook';
import { walletCopy as c } from './wallet-copy';

/**
 * `/pay/checkout`: where the crypto customers pay at checkout goes (J-merchant-04, launch money model). The business gives
 * its own wallet's public key; svc-pay derives a fresh address of that wallet for each payment, so the money never passes
 * through INTAFACED. The first address is shown so the owner can check it against their wallet. A private key is refused
 * by the service before anything is stored. Saving or changing requires a fresh confirmation bound to the new key;
 * changing an existing wallet waits out the hold while the owner can cancel it.
 */
export function ReceivingWallet({ portal, merchantId, id }: { portal: PortalApi; merchantId: string; id?: string }) {
  const { resource, reload } = useResource((s) => portal.receivingWallet(s), 'portal:receiving-wallet');
  // Kept here, not in the form: a save reloads the wallet and draws a fresh form, and its answer must stay on screen.
  const [note, setNote] = useState<Note | null>(null);
  return (
    <Section id={id} title={c.t('title')} description={c.t('purpose')}>
      <Gate resource={resource} retry={reload} rows={3}>
        {(wallet) => (
          <WalletForm
            key={wallet.version}
            wallet={wallet}
            merchantId={merchantId}
            portal={portal}
            onSaved={reload}
            note={note}
            setNote={setNote}
          />
        )}
      </Gate>
    </Section>
  );
}

type Note = { ok: boolean; text: string };

function WalletForm({
  wallet,
  merchantId,
  portal,
  onSaved,
  note,
  setNote,
}: {
  wallet: Wallet;
  merchantId: string;
  portal: PortalApi;
  onSaved: () => void;
  note: Note | null;
  setNote: (note: Note | null) => void;
}) {
  const may = useMayChangeLook();
  const access = useOptionalMerchantAccess();
  const isOwner = access?.can('owner') ?? false;
  const [key, setKey] = useState(wallet.extendedPublicKey ?? '');
  const [proof, setProof] = useState<DestinationProof>({ code: '' });
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const typed = key.trim();
  const changed = typed !== '' && typed !== (wallet.extendedPublicKey ?? '');

  async function save() {
    if (!changed) return;
    setBusy(true);
    setNote(null);
    try {
      // The request id comes from what is saved and the version it is saved over: sending the same save again after a
      // lost answer is the same request, and the service answers with the wallet it already saved.
      const requestId = await imageRequestId(new Blob([JSON.stringify({ expectedVersion: wallet.version, key: typed })]));
      let stepUpApprovalId: string | undefined;
      // Never send a private key to the identity service: let svc-pay refuse it directly before confirmation.
      if (!/^[xyzt]prv/i.test(typed)) {
        const currentProof = proof;
        // A code is good once: the next try asks for a new one, whatever this one's answer.
        if ('code' in currentProof) setProof({ code: '' });
        const approved = await portal.confirmReceivingWallet({ merchantId, family: 'evm', extendedPublicKey: typed }, currentProof);
        if (!approved.ok) {
          setNote({ ok: false, text: approved.message });
          return;
        }
        stepUpApprovalId = approved.data.stepUpApprovalId;
      }
      const result = await portal.saveReceivingWallet({
        requestId,
        expectedVersion: wallet.version,
        family: 'evm',
        extendedPublicKey: typed,
        ...(stepUpApprovalId ? { stepUpApprovalId } : {}),
      });
      if (result.ok) {
        setNote({ ok: true, text: result.data.wallet.pending ? c.t('savedPending') : c.t('saved') });
        onSaved();
      } else {
        setNote({ ok: false, text: result.message });
        if (result.code === 'pay.receiving_wallet_stale' || result.code === 'pay.receiving_wallet_change_pending') onSaved();
      }
    } finally {
      setBusy(false);
    }
  }

  async function cancelPending() {
    setCancelling(true);
    setNote(null);
    try {
      const result = await portal.cancelReceivingWalletPending();
      if (result.ok) {
        setNote({ ok: true, text: c.t('cancelledPending') });
        onSaved();
      } else {
        setNote({ ok: false, text: result.message });
        if (result.code === 'pay.receiving_wallet_not_pending') onSaved();
      }
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div data-testid="form-stack">
      <p className="lt-hint" role="status" data-testid="receiving-wallet-state">
        {wallet.set && wallet.savedAt ? (
          <>
            {c.t('savedOn')} <DateTime value={wallet.savedAt} />
          </>
        ) : (
          c.t('unset')
        )}
      </p>
      {wallet.pending && (
        <div data-testid="receiving-wallet-pending">
          <p>
            <strong>{c.t('pendingTitle')}</strong> · {c.t('pendingUntil')} <DateTime value={wallet.pending.activatesAt} />
          </p>
          <p className="lt-hint">{c.t('pendingHint')}</p>
          <p>{c.t('pendingFirstAddress')}</p>
          <code data-testid="receiving-wallet-pending-first-address" className="lt-mono">
            {wallet.pending.firstAddress}
          </code>
          {isOwner ? (
            <div className="lt-actions">
              <Button tone="quiet" disabled={busy || cancelling} onClick={() => void cancelPending()}>
                {cancelling ? c.t('cancellingPending') : c.t('cancelPending')}
              </Button>
            </div>
          ) : (
            <p className="lt-hint" role="note">
              {c.t('cancelOwnerOnly')}
            </p>
          )}
        </div>
      )}
      {!may.allowed && (
        <p className="lt-hint" role="note">
          {c.t(may.unverified ? 'unverified' : 'noWrite')}
        </p>
      )}
      <Field
        label={c.t('key')}
        hint={c.t('keyHint')}
        required
        value={key}
        autoComplete="off"
        spellCheck={false}
        disabled={!may.allowed || busy || cancelling}
        onChange={(e) => setKey(e.target.value)}
      />
      {may.allowed && <DestinationConfirm proof={proof} onChange={setProof} hint={c.t('confirmHint')} />}
      {wallet.firstAddress && (
        <div>
          <p>{c.t('firstAddress')}</p>
          <code data-testid="receiving-wallet-first-address" className="lt-mono">
            {wallet.firstAddress}
          </code>
          <p className="lt-hint">{c.t('firstAddressHint')}</p>
        </div>
      )}
      {note && (
        <p className="lt-hint" role={note.ok ? 'status' : 'alert'}>
          {note.text}
        </p>
      )}
      <div className="lt-actions">
        <Button tone="primary" disabled={!may.allowed || !changed || busy || cancelling} onClick={() => void save()}>
          {busy ? c.t('saving') : c.t('save')}
        </Button>
      </div>
    </div>
  );
}
