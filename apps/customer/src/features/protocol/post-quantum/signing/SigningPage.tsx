import { useState } from 'react';
import { localeDateTime } from '@intafaced/i18n/display';
import { Button, ButtonLink } from '@intafaced/ui/lit';
import { FlowTemplate, type Refusal } from '@intafaced/ui/lit/templates';
import { approvalDigest, approvalOf, expiryOf, signedReturnLink, signerOf, type PqApproval, type PqSigner } from '../pq-approval';
import { postQuantumCopy } from '../post-quantum-copy';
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
 * The signing page approving a trading key for the post-quantum account (J-wallet-27 #4). It shows what is approved,
 * decoded from the address it was opened with, works out the 32 bytes the account will check from those fields alone,
 * and has one of the person's passkeys sign them: one passkey prompt. Only the signature and which passkey made it go
 * back to the app.
 */
function ApprovalSigning({ visit, approval }: { visit: string; approval: PqApproval }) {
  const { t } = postQuantumCopy.useCopy();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [signed, setSigned] = useState<{ by: PqSigner; href: string } | null>(null);
  const until = expiryOf(approval.name);

  async function approve() {
    setBusy(true);
    setRefusal(null);
    const result = await signWithPqPasskey(hexBytes(approvalDigest(approval)));
    setBusy(false);
    if (!result.ok) return setRefusal(passkeyRefusal(result.failure, t));
    const by = signerOf(approval, result.publicKey);
    if (!by)
      return setRefusal({
        variant: 'refused',
        title: t('notThisAccountTitle'),
        body: t('notThisAccountBody'),
        reference: 'not_this_account',
      });
    setSigned({ by, href: signedReturnLink(window.location.href, visit, by, result.signature) });
  }

  return (
    <FlowTemplate
      title={t('signTitle')}
      description={t('signDescription')}
      state={{ kind: 'ready', ...(refusal ? { partial: { missing: refusal } } : {}) }}
      step={
        <section data-panel="pq-approve">
          <h2>{t('approveTitle')}</h2>
          <p>{t('approveWhat')}</p>
          <dl className="lt-kv">
            <div>
              <dt>{t('tradingKey')}</dt>
              <dd data-pq-approve="key">{approval.key}</dd>
            </div>
            <div>
              <dt>{t('keyUntil')}</dt>
              <dd data-pq-approve="until">{until === null ? '' : localeDateTime(new Date(until))}</dd>
            </div>
            <div>
              <dt>{t('address')}</dt>
              <dd data-pq-approve="account">{approval.account}</dd>
            </div>
            <div>
              <dt>{t('network')}</dt>
              <dd data-pq-approve="chain">{approval.chainId}</dd>
            </div>
            <div>
              <dt>{t('approvalNumber')}</dt>
              <dd data-pq-approve="nonce">{approval.nonce}</dd>
            </div>
            <div>
              <dt>{t('approvalUntil')}</dt>
              <dd data-pq-approve="deadline">{localeDateTime(new Date(Number(approval.deadline) * 1000))}</dd>
            </div>
          </dl>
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

interface Made {
  id: ArrayBuffer;
  publicKey: string;
}

/**
 * The separate signing page (J-wallet-27 #2, #4), on the app's `sign.` host: the person makes the passkey and the backup
 * passkey of their post-quantum account here, and goes back to the app with the two public keys; later, one of them
 * approves what the account does.
 */
export function SigningPage() {
  const [asked] = useState(() => approvalOf(window.location.href));
  return asked ? <ApprovalSigning visit={asked.visit} approval={asked.approval} /> : <TurnOnSigning />;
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
