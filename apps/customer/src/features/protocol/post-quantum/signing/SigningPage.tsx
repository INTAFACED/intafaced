import { useState, type ReactNode } from 'react';
import { Icon, Key, Lines, Origin, Panel, PFoot, PLine, Row, Rows } from '@intafaced/ui/app';
import type { Refusal } from '@intafaced/ui/lit/templates';
import { approvalDigest, approvalOf, expiryOf, signedReturnLink, signerOf, type PqApproval, type PqSigner } from '../pq-approval';
import { addressApprovalDigest, addressApprovalOf, type PqAddressApproval } from '../pq-address-approval';
import { passkeyApprovalDigest, passkeyApprovalOf, type PqPasskeyApproval } from '../pq-passkey-approval';
import { withdrawApprovalDigest, withdrawApprovalOf, type PqWithdrawApproval } from '../pq-withdraw-approval';
import { evmMoveApprovalDigest, evmMoveApprovalOf, type PqEvmMoveApproval } from '../pq-evm-move-approval';
import { postQuantumCopy, waitText } from '../post-quantum-copy';
import { Addr, PressKey, RefusalWords, UsdcFigure } from '../pq-parts';
import { appLink, returnLink, visitOf } from '../signing-link';
import { makePqPasskey, signWithPqPasskey, type PasskeyFailure } from './pq-passkey';
import { usePreferences } from '../../../../shared/preferences';
import { stamp } from '../../../../shared/time';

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

function SigningFrame({ panel, title, what, children }: { panel: string; title: string; what: string; children: ReactNode }) {
  const { t } = postQuantumCopy.useCopy();
  return (
    <div data-system="app" className="app-shell app-scope">
      <Origin host={window.location.host} words={t('signingPage')} />
      <main className="app-sign" data-panel={panel}>
        <header className="app-signhead">
          <h1 className="app-title">{title}</h1>
          <p>{what}</p>
        </header>
        {children}
      </main>
    </div>
  );
}

function BackLink() {
  const { t } = postQuantumCopy.useCopy();
  return (
    <a className="app-link" href={appLink(window.location.href)}>
      {t('backToApp')}
    </a>
  );
}

function PqSigning(props: {
  visit: string;
  keys: Pick<PqApproval, 'mainKey' | 'backupKey'>;
  digest: string;
  panel: string;
  title: string;
  what: string;
  amount?: { figure: string; test: boolean };
  lines: readonly Shown[];
  refuseSigner?: (by: PqSigner) => Refusal | null;
}) {
  const { visit, keys, digest, panel, title, what, amount, lines, refuseSigner } = props;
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
    <SigningFrame panel={panel} title={title} what={what}>
      <Panel title={t('youAreSigning')}>
        {amount ? <UsdcFigure figure={amount.figure} test={amount.test} marks={{ 'data-pq-approve': 'amount' }} /> : null}
        <Lines
          lines={lines.map(({ label, field, value, mono }) => ({
            label,
            value: mono ? <Addr marks={{ 'data-pq-approve': field }}>{value}</Addr> : <span data-pq-approve={field}>{value}</span>,
          }))}
        />
        {refusal ? <RefusalWords refusal={refusal} /> : null}
        <PFoot col>
          {busy ? (
            <p role="status" className="app-label">
              {t('signing')}
            </p>
          ) : null}
          {signed ? (
            <>
              <p role="status" className="app-label" data-pq-signed-by={signed.by}>
                {t('signedBy', { passkey: signed.by === 'main' ? t('main') : t('backup') })}
              </p>
              <Key variant="lime" wide="money-last-step" href={signed.href}>
                {t('backToApp')}
              </Key>
            </>
          ) : (
            <>
              <PressKey lime wide off={busy} busy={busy} onPress={() => void approve()}>
                {t('approveWithPasskey')}
              </PressKey>
              <BackLink />
            </>
          )}
        </PFoot>
      </Panel>
      <PLine>{t('approveSummary')}</PLine>
      <PLine>{t('summaryKeys')}</PLine>
    </SigningFrame>
  );
}

interface Shown {
  label: string;
  field: string;
  value: string;
  mono?: boolean;
}

function ApprovalSigning({ visit, approval }: { visit: string; approval: PqApproval }) {
  const { t } = postQuantumCopy.useCopy();
  const { timeZone } = usePreferences();
  const until = expiryOf(approval.name);
  return (
    <PqSigning
      visit={visit}
      keys={approval}
      digest={approvalDigest(approval)}
      panel="pq-approve"
      title={t('approveTitle')}
      what={t('approveWhat')}
      lines={[
        { label: t('tradingKey'), field: 'key', value: approval.key, mono: true },
        { label: t('keyUntil'), field: 'until', value: until === null ? '' : stamp(until, timeZone) },
        { label: t('address'), field: 'account', value: approval.account, mono: true },
        { label: t('network'), field: 'chain', value: String(approval.chainId) },
        { label: t('approvalNumber'), field: 'nonce', value: approval.nonce },
        { label: t('approvalUntil'), field: 'deadline', value: stamp(Number(approval.deadline) * 1000, timeZone) },
      ]}
    />
  );
}

function AddressSigning({ visit, approval }: { visit: string; approval: PqAddressApproval }) {
  const { t } = postQuantumCopy.useCopy();
  const { timeZone } = usePreferences();
  const adding = approval.action === 'add';
  return (
    <PqSigning
      visit={visit}
      keys={approval}
      digest={addressApprovalDigest(approval)}
      panel="pq-address-approve"
      title={adding ? t('addAddressTitle') : t('cancelAddressTitle')}
      what={adding ? t('addAddressWhat', { wait: waitText(approval.delaySeconds, t) }) : t('cancelAddressWhat')}
      lines={[
        { label: t('withdrawalAddress'), field: 'to', value: approval.to, mono: true },
        ...(adding ? [{ label: t('addressWait'), field: 'wait', value: waitText(approval.delaySeconds, t) }] : []),
        { label: t('address'), field: 'account', value: approval.account, mono: true },
        { label: t('network'), field: 'chain', value: String(approval.chainId) },
        { label: t('approvalNumber'), field: 'nonce', value: approval.nonce },
        { label: t('approvalUntil'), field: 'deadline', value: stamp(Number(approval.deadline) * 1000, timeZone) },
      ]}
    />
  );
}

function WithdrawSigning({ visit, approval }: { visit: string; approval: PqWithdrawApproval }) {
  const { t } = postQuantumCopy.useCopy();
  const { timeZone } = usePreferences();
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
      amount={{ figure: approval.amount, test: approval.test }}
      lines={[
        { label: t('withdrawFrom'), field: 'from', value: evm ? t('fromEvm') : t('fromVenue') },
        { label: t('withdrawalAddress'), field: 'to', value: approval.to, mono: true },
        { label: t('leftToday'), field: 'left', value: usdc(approval.leftToday) },
        { label: t('address'), field: 'account', value: approval.account, mono: true },
        { label: t('network'), field: 'chain', value: String(approval.chainId) },
        { label: t('approvalNumber'), field: 'nonce', value: approval.nonce },
        { label: t('approvalUntil'), field: 'deadline', value: stamp(Number(approval.deadline) * 1000, timeZone) },
      ]}
    />
  );
}

function EvmMoveSigning({ visit, approval }: { visit: string; approval: PqEvmMoveApproval }) {
  const { t } = postQuantumCopy.useCopy();
  const { timeZone } = usePreferences();
  return (
    <PqSigning
      visit={visit}
      keys={approval}
      digest={evmMoveApprovalDigest(approval)}
      panel="pq-evm-move-approve"
      title={t('evmMoveSignTitle')}
      what={t('evmMoveWhat')}
      amount={{ figure: approval.amount, test: approval.test }}
      lines={[
        { label: t('withdrawFrom'), field: 'from', value: t('fromVenue') },
        { label: t('evmTitle'), field: 'to', value: approval.account, mono: true },
        { label: t('network'), field: 'chain', value: String(approval.chainId) },
        { label: t('approvalNumber'), field: 'nonce', value: approval.nonce },
        { label: t('approvalUntil'), field: 'deadline', value: stamp(Number(approval.deadline) * 1000, timeZone) },
      ]}
    />
  );
}

function PasskeySigning({ visit, approval }: { visit: string; approval: PqPasskeyApproval }) {
  const { t } = postQuantumCopy.useCopy();
  const { timeZone } = usePreferences();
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
      lines={[
        { label: t('removedPasskey'), field: 'remove', value: approval.remove === 'main' ? t('main') : t('backup') },
        { label: t('passkeyKey'), field: 'key', value: approval.key, mono: true },
        { label: t('address'), field: 'account', value: approval.account, mono: true },
        { label: t('network'), field: 'chain', value: String(approval.chainId) },
        { label: t('approvalNumber'), field: 'nonce', value: approval.nonce },
        { label: t('approvalUntil'), field: 'deadline', value: stamp(Number(approval.deadline) * 1000, timeZone) },
      ]}
    />
  );
}

interface Made {
  id: ArrayBuffer;
  publicKey: string;
}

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
  const added = (made: Made | null, which: 'main' | 'backup') => (
    <span className="app-label app-t2" data-pq-passkey={which}>
      {made ? t('added') : t('notAdded')}
    </span>
  );
  return (
    <SigningFrame panel="pq-signing" title={t('signTurnOnTitle')} what={t('signTurnOnWhat')}>
      <Panel title={visit ? t('signPasskeys') : undefined}>
        {visit ? (
          <>
            <Rows>
              <li>
                <Row lead={<Icon name="finger" small />} name={t('main')} trailing={added(main, 'main')} />
              </li>
              <li>
                <Row lead={<Icon name="finger" small />} name={t('backup')} trailing={added(backup, 'backup')} />
              </li>
            </Rows>
            {refusal ? <RefusalWords refusal={refusal} /> : null}
            <PFoot col>
              {busy ? (
                <p role="status" className="app-label">
                  {t('making')}
                </p>
              ) : null}
              <div className="app-keys">
                {main ? null : (
                  <PressKey lime={refusal === null} off={busy} busy={busy} onPress={() => void make(t('signLabelMain'), setMain)}>
                    {t('makeMain')}
                  </PressKey>
                )}
                {main && !backup ? (
                  <PressKey lime off={busy} busy={busy} onPress={() => void make(t('signLabelBackup'), setBackup)}>
                    {t('makeBackup')}
                  </PressKey>
                ) : null}
                {back ? (
                  <Key variant="lime" href={back}>
                    {t('done')}
                  </Key>
                ) : main ? (
                  <PressKey off={busy} onPress={noBackup}>
                    {t('done')}
                  </PressKey>
                ) : null}
              </div>
              {back ? null : <BackLink />}
            </PFoot>
          </>
        ) : (
          <>
            <RefusalWords refusal={noVisit} />
            <PFoot>
              <BackLink />
            </PFoot>
          </>
        )}
      </Panel>
      <PLine>{t('summaryKeys')}</PLine>
      <PLine>{t('summaryBackup')}</PLine>
    </SigningFrame>
  );
}
