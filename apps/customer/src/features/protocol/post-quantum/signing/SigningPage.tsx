import { useState, type ReactNode } from 'react';
import { localeDateTime } from '@intafaced/i18n/display';
import { Button, ButtonLink } from '@intafaced/ui/lit';
import { FlowTemplate, type Refusal } from '@intafaced/ui/lit/templates';
import { approvalDigest, approvalOf, expiryOf, signedReturnLink, signerOf, type PqApproval, type PqSigner } from '../pq-approval';
import { addressApprovalDigest, addressApprovalOf, type PqAddressApproval } from '../pq-address-approval';
import { passkeyApprovalDigest, passkeyApprovalOf, type PqPasskeyApproval } from '../pq-passkey-approval';
import { withdrawApprovalDigest, withdrawApprovalOf, type PqWithdrawApproval } from '../pq-withdraw-approval';
import { evmMoveApprovalDigest, evmMoveApprovalOf, type PqEvmMoveApproval } from '../pq-evm-move-approval';
import { postQuantumCopy, waitText } from '../post-quantum-copy';
import { returnLink, visitOf } from '../signing-link';
import { makePqPasskey, signWithPqPasskey, type PasskeyFailure } from './pq-passkey';

type T = ReturnType<typeof postQuantumCopy.useCopy>['t'];

function passkeyRefusal(failure: PasskeyFailure, t: T): Refusal {
  const said = {
    no_prf: { title: t('noPrfTitle'), body: t('noPrfBody') },
    passkey: { title: t('passkeyTitle'), body: t('passkeyBody') },
    unsupported: { title: t('unsupportedTitle'), body: t('unsupportedBody') },
  }[failure];
  return { variant: 'refused', ...said, reference: failure };
}

const hexBytes = (hex: string) => new Uint8Array((hex.slice(2).match(/../g) ?? []).map((b) => Number.parseInt(b, 16)));

/**
 * One post-quantum approval on the signing page (J-wallet-27 #4, #5, #6): it shows what is approved, decoded from the address
 * it was opened with, has one of the person's passkeys sign the 32 bytes the account will check (worked out by the caller
 * from those same fields alone): one passkey prompt. Only the signature and which passkey made it go back to the app.
 */
function PqSigning(props: {
  visit: string;
  keys: Pick<PqApproval, 'mainKey' | 'backupKey'>;
  digest: string;
  panel: string;
  title: string;
  what: string;
  rows: ReactNode;
  /** A signer this approval can't take, named before anything goes back to the app. */
  refuseSigner?: (by: PqSigner) => Refusal | null;
}) {
  const { visit, keys, digest, panel, title, what, rows, refuseSigner } = props;
  const { t } = postQuantumCopy.useCopy();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [signed, setSigned] = useState<{ by: PqSigner; href: string } | null>(null);

  async function approve() {
    setBusy(true);
    setRefusal(null);
    const result = await signWithPqPasskey(hexBytes(digest));
    setBusy(false);
    if (!result.ok) return setRefusal(passkeyRefusal(result.failure, t));
    const by = signerOf(keys, result.publicKey);
    if (!by)
      return setRefusal({
        variant: 'refused',
        title: t('notThisAccountTitle'),
        body: t('notThisAccountBody'),
        reference: 'not_this_account',
      });
    const wrong = refuseSigner?.(by);
    if (wrong) return setRefusal(wrong);
    setSigned({ by, href: signedReturnLink(window.location.href, visit, by, result.signature) });
  }

  return (
    <FlowTemplate
      title={t('signTitle')}
      description={t('signDescription')}
      state={{ kind: 'ready', ...(refusal ? { partial: { missing: refusal } } : {}) }}
      step={
        <section data-panel={panel}>
          <h2>{title}</h2>
          <p>{what}</p>
          <dl className="lt-kv">{rows}</dl>
          {busy ? <p role="status">{t('signing')}</p> : null}
          {signed ? (
            <p role="status" data-pq-signed-by={signed.by}>
              {t('signedBy', { passkey: signed.by === 'main' ? t('main') : t('backup') })}
            </p>
          ) : null}
        </section>
      }
      actions={
        signed ? (
          <ButtonLink tone="primary" href={signed.href}>
            {t('backToApp')}
          </ButtonLink>
        ) : (
          <Button tone="primary" disabled={busy} aria-busy={busy || undefined} onClick={() => void approve()}>
            {t('approveWithPasskey')}
          </Button>
        )
      }
      summary={
        <div>
          <p>{t('approveSummary')}</p>
          <p>{t('summaryKeys')}</p>
        </div>
      }
    />
  );
}

function Row({ label, field, value }: { label: string; field: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd data-pq-approve={field}>{value}</dd>
    </div>
  );
}

/** Approving a trading key for the post-quantum account (J-wallet-27 #4). */
function ApprovalSigning({ visit, approval }: { visit: string; approval: PqApproval }) {
  const { t } = postQuantumCopy.useCopy();
  const until = expiryOf(approval.name);
  return (
    <PqSigning
      visit={visit}
      keys={approval}
      digest={approvalDigest(approval)}
      panel="pq-approve"
      title={t('approveTitle')}
      what={t('approveWhat')}
      rows={
        <>
          <Row label={t('tradingKey')} field="key" value={approval.key} />
          <Row label={t('keyUntil')} field="until" value={until === null ? '' : localeDateTime(new Date(until))} />
          <Row label={t('address')} field="account" value={approval.account} />
          <Row label={t('network')} field="chain" value={String(approval.chainId)} />
          <Row label={t('approvalNumber')} field="nonce" value={approval.nonce} />
          <Row label={t('approvalUntil')} field="deadline" value={localeDateTime(new Date(Number(approval.deadline) * 1000))} />
        </>
      }
    />
  );
}

/** Adding or cancelling a withdrawal address of the post-quantum account (J-wallet-27 #5). */
function AddressSigning({ visit, approval }: { visit: string; approval: PqAddressApproval }) {
  const { t } = postQuantumCopy.useCopy();
  const adding = approval.action === 'add';
  return (
    <PqSigning
      visit={visit}
      keys={approval}
      digest={addressApprovalDigest(approval)}
      panel="pq-address-approve"
      title={adding ? t('addAddressTitle') : t('cancelAddressTitle')}
      what={adding ? t('addAddressWhat', { wait: waitText(approval.delaySeconds, t) }) : t('cancelAddressWhat')}
      rows={
        <>
          <Row label={t('withdrawalAddress')} field="to" value={approval.to} />
          {adding ? <Row label={t('addressWait')} field="wait" value={waitText(approval.delaySeconds, t)} /> : null}
          <Row label={t('address')} field="account" value={approval.account} />
          <Row label={t('network')} field="chain" value={String(approval.chainId)} />
          <Row label={t('approvalNumber')} field="nonce" value={approval.nonce} />
          <Row label={t('approvalUntil')} field="deadline" value={localeDateTime(new Date(Number(approval.deadline) * 1000))} />
        </>
      }
    />
  );
}

/**
 * Sending USDC from the post-quantum account to one of its waited withdrawal addresses (J-wallet-27 #6), from its venue
 * account or, as its own signed action, from its HyperEVM side (#9).
 */
function WithdrawSigning({ visit, approval }: { visit: string; approval: PqWithdrawApproval }) {
  const { t } = postQuantumCopy.useCopy();
  const usdc = (figure: string) => (approval.test ? `TEST ${figure} USDC` : `${figure} USDC`);
  const evm = approval.from === 'evm';
  return (
    <PqSigning
      visit={visit}
      keys={approval}
      digest={withdrawApprovalDigest(approval)}
      panel="pq-withdraw-approve"
      title={evm ? t('withdrawEvmSignTitle') : t('withdrawSignTitle')}
      what={evm ? t('withdrawEvmWhat') : t('withdrawWhat')}
      rows={
        <>
          <Row label={t('withdrawAmountRow')} field="amount" value={usdc(approval.amount)} />
          <Row label={t('withdrawFrom')} field="from" value={evm ? t('fromEvm') : t('fromVenue')} />
          <Row label={t('withdrawalAddress')} field="to" value={approval.to} />
          <Row label={t('leftToday')} field="left" value={usdc(approval.leftToday)} />
          <Row label={t('address')} field="account" value={approval.account} />
          <Row label={t('network')} field="chain" value={String(approval.chainId)} />
          <Row label={t('approvalNumber')} field="nonce" value={approval.nonce} />
          <Row label={t('approvalUntil')} field="deadline" value={localeDateTime(new Date(Number(approval.deadline) * 1000))} />
        </>
      }
    />
  );
}

/** Moving USDC from the post-quantum account's venue account to its own HyperEVM side (J-wallet-27 #9). */
function EvmMoveSigning({ visit, approval }: { visit: string; approval: PqEvmMoveApproval }) {
  const { t } = postQuantumCopy.useCopy();
  return (
    <PqSigning
      visit={visit}
      keys={approval}
      digest={evmMoveApprovalDigest(approval)}
      panel="pq-evm-move-approve"
      title={t('evmMoveSignTitle')}
      what={t('evmMoveWhat')}
      rows={
        <>
          <Row
            label={t('withdrawAmountRow')}
            field="amount"
            value={approval.test ? `TEST ${approval.amount} USDC` : `${approval.amount} USDC`}
          />
          <Row label={t('withdrawFrom')} field="from" value={t('fromVenue')} />
          <Row label={t('evmTitle')} field="to" value={approval.account} />
          <Row label={t('network')} field="chain" value={String(approval.chainId)} />
          <Row label={t('approvalNumber')} field="nonce" value={approval.nonce} />
          <Row label={t('approvalUntil')} field="deadline" value={localeDateTime(new Date(Number(approval.deadline) * 1000))} />
        </>
      }
    />
  );
}

/** Removing one of the post-quantum account's two passkeys, signed by the other one (J-wallet-27 #8). */
function PasskeySigning({ visit, approval }: { visit: string; approval: PqPasskeyApproval }) {
  const { t } = postQuantumCopy.useCopy();
  return (
    <PqSigning
      visit={visit}
      keys={approval}
      digest={passkeyApprovalDigest(approval)}
      panel="pq-passkey-approve"
      title={t('removeSignTitle')}
      what={t('removeWhat')}
      refuseSigner={(by) =>
        by === approval.remove
          ? { variant: 'refused', title: t('selfRemoveTitle'), body: t('selfRemoveBody'), reference: 'own_removal' }
          : null
      }
      rows={
        <>
          <Row label={t('removedPasskey')} field="remove" value={approval.remove === 'main' ? t('main') : t('backup')} />
          <Row label={t('passkeyKey')} field="key" value={approval.key} />
          <Row label={t('address')} field="account" value={approval.account} />
          <Row label={t('network')} field="chain" value={String(approval.chainId)} />
          <Row label={t('approvalNumber')} field="nonce" value={approval.nonce} />
          <Row label={t('approvalUntil')} field="deadline" value={localeDateTime(new Date(Number(approval.deadline) * 1000))} />
        </>
      }
    />
  );
}

interface Made {
  id: ArrayBuffer;
  publicKey: string;
}

/**
 * The separate signing page (J-wallet-27 #2, #4, #5, #6, #8, #9), on the app's `sign.` host: the person makes the passkey and
 * the backup passkey of their post-quantum account here, and goes back to the app with the two public keys; later, one of
 * them approves what the account does: a trading key, adding or cancelling a withdrawal address, a withdrawal, a move to
 * the HyperEVM side, or removing the other passkey.
 */
export function SigningPage() {
  const [asked] = useState(() => approvalOf(window.location.href));
  const [address] = useState(() => addressApprovalOf(window.location.href));
  const [withdrawal] = useState(() => withdrawApprovalOf(window.location.href));
  const [passkey] = useState(() => passkeyApprovalOf(window.location.href));
  const [evmMove] = useState(() => evmMoveApprovalOf(window.location.href));
  if (asked) return <ApprovalSigning visit={asked.visit} approval={asked.approval} />;
  if (address) return <AddressSigning visit={address.visit} approval={address.approval} />;
  if (withdrawal) return <WithdrawSigning visit={withdrawal.visit} approval={withdrawal.approval} />;
  if (passkey) return <PasskeySigning visit={passkey.visit} approval={passkey.approval} />;
  if (evmMove) return <EvmMoveSigning visit={evmMove.visit} approval={evmMove.approval} />;
  return <TurnOnSigning />;
}

/** The signing page making the account's two passkeys (J-wallet-27 #2). */
function TurnOnSigning() {
  const { t } = postQuantumCopy.useCopy();
  const [visit] = useState(() => visitOf(window.location.href));
  const [main, setMain] = useState<Made | null>(null);
  const [backup, setBackup] = useState<Made | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);

  const refused = (failure: PasskeyFailure): Refusal => passkeyRefusal(failure, t);

  async function make(label: string, keep: (made: Made) => void) {
    setBusy(true);
    setRefusal(null);
    const result = await makePqPasskey(label, main ? [main.id] : []);
    setBusy(false);
    if (result.ok) keep(result);
    else setRefusal(refused(result.failure));
  }

  const back =
    visit && main && backup && main.publicKey !== backup.publicKey
      ? returnLink(window.location.href, visit, { mainKey: main.publicKey, backupKey: backup.publicKey })
      : null;
  const noBackup = () => setRefusal({ variant: 'refused', title: t('noBackupTitle'), body: t('noBackupBody'), reference: 'no_backup' });

  const noVisit: Refusal = { variant: 'refused', title: t('noVisitTitle'), body: t('noVisitBody') };
  return (
    <FlowTemplate
      title={t('signTitle')}
      description={t('signDescription')}
      state={visit ? { kind: 'ready', ...(refusal ? { partial: { missing: refusal } } : {}) } : { kind: 'refused', refusal: noVisit }}
      steps={{ labels: [t('main'), t('backup'), t('done')], current: backup ? 2 : main ? 1 : 0 }}
      step={
        <section data-panel="pq-signing">
          <p>{t('signWhat')}</p>
          <dl className="lt-kv">
            <div>
              <dt>{t('main')}</dt>
              <dd data-pq-passkey="main">{main ? t('added') : t('notAdded')}</dd>
            </div>
            <div>
              <dt>{t('backup')}</dt>
              <dd data-pq-passkey="backup">{backup ? t('added') : t('notAdded')}</dd>
            </div>
          </dl>
          {busy ? <p role="status">{t('making')}</p> : null}
        </section>
      }
      actions={
        <>
          {main ? null : (
            <Button tone="primary" disabled={busy} onClick={() => void make(t('signLabelMain'), setMain)}>
              {t('makeMain')}
            </Button>
          )}
          {main && !backup ? (
            <Button tone="primary" disabled={busy} onClick={() => void make(t('signLabelBackup'), setBackup)}>
              {t('makeBackup')}
            </Button>
          ) : null}
          {back ? (
            <ButtonLink tone="primary" href={back}>
              {t('done')}
            </ButtonLink>
          ) : main ? (
            <Button disabled={busy} onClick={noBackup}>
              {t('done')}
            </Button>
          ) : null}
        </>
      }
      summary={
        <div>
          <p>{t('summaryKeys')}</p>
          <p>{t('summaryBackup')}</p>
        </div>
      }
    />
  );
}
