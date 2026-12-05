import { useState } from 'react';
import { Button, ButtonLink } from '@intafaced/ui/lit';
import { FlowTemplate, type Refusal } from '@intafaced/ui/lit/templates';
import { postQuantumCopy } from '../post-quantum-copy';
import { returnLink, visitOf } from '../signing-link';
import { makePqPasskey, type PasskeyFailure } from './pq-passkey';

interface Made {
  id: ArrayBuffer;
  publicKey: string;
}

/**
 * The separate signing page (J-wallet-27 #2), on the app's `sign.` host: the person makes the passkey and the backup passkey
 * of their post-quantum account here, and goes back to the app with the two public keys.
 */
export function SigningPage() {
  const { t } = postQuantumCopy.useCopy();
  const [visit] = useState(() => visitOf(window.location.href));
  const [main, setMain] = useState<Made | null>(null);
  const [backup, setBackup] = useState<Made | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);

  const refused = (failure: PasskeyFailure): Refusal => {
    const said = {
      no_prf: { title: t('noPrfTitle'), body: t('noPrfBody') },
      passkey: { title: t('passkeyTitle'), body: t('passkeyBody') },
      unsupported: { title: t('unsupportedTitle'), body: t('unsupportedBody') },
    }[failure];
    return { variant: 'refused', ...said, reference: failure };
  };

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
