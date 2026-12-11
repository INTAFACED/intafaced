import { useRef, useState, type FormEvent } from 'react';
import { Checkbox, Select, TextArea } from '@intafaced/ui/lit';
import { Button, EmptyState, Failure, Field, Loading, Page } from '../../shared/ui';
import { useResource, type Resource } from '../../shared/resource';
import type { ApiClient, ApiResult } from '../../shared/api';
import { useSession } from '../session';
import { date, type ActionSpec, useBankRecord } from './components';
import { type Destination, type DestinationCheck, type DestinationReadiness, type WithdrawAsset } from './contracts';
import { moneyRefusalWords } from './money-refusal-copy';
import { DepthPanel } from './DepthParts';
import { WithdrawStepUp } from './WithdrawStepUp';
import { SAVED_STATE_WORDS, checkAddress, checkLabel, checkTag, coolingOf, shortenAddress, shownState } from './withdraw-model';
import { withdrawalCopy } from './withdrawal-copy';
import './bank-depth.css';
import {
  BANK_RAMPS_DESTINATIONS_NETWORKS,
  BANK_RAMPS_DESTINATIONS_LIST,
  BANK_RAMPS_DESTINATIONS_READINESS,
  BANK_RAMPS_DESTINATIONS_APPROVAL_ON_DEVICE,
  BANK_RAMPS_DESTINATIONS_APPROVAL_REQUEST_MAIL,
  BANK_RAMPS_DESTINATIONS_OWNERSHIP_START,
  BANK_RAMPS_DESTINATIONS_OWNERSHIP_VERIFY,
  BANK_RAMPS_DESTINATIONS_CHECK,
  BANK_RAMPS_DESTINATIONS_SAVE,
  BANK_RAMPS_DESTINATIONS_REMOVE,
} from '@intafaced/contracts/bank-ramps-procedures';
import { BANK_RAMPS_DESTINATIONS_RENAME } from '@intafaced/contracts/bank-ramps-destinations-procedures';

const OWNERSHIP_KEYS = { pending: 'aOwnPending', expired: 'aOwnExpired' } as const;

const provable = (row: Destination) => row.kind === 'crypto' && row.origin === 'customer' && row.state !== 'archived';

export function AddressTable({
  rows,
  now = Date.now(),
  onRename,
  onRemove,
  onProve,
  onUse,
}: {
  rows: readonly Destination[];
  now?: number;
  onRename?: (row: Destination) => void;
  onRemove?: (row: Destination) => void;
  onProve?: (row: Destination) => void;
  onUse?: (row: Destination) => void;
}) {
  const { t } = withdrawalCopy.useCopy();
  return (
    <>
      <div className="withdrawal-address-scroll">
        <table className="bd-table" data-testid="address-table">
          <thead>
            <tr>
              <th scope="col">{t('aColLabel')}</th>
              <th scope="col">{t('aColKind')}</th>
              <th scope="col">{t('aColNetwork')}</th>
              <th scope="col">{t('aColAddress')}</th>
              <th scope="col">{t('aColAdded')}</th>
              <th scope="col">{t('aColCooling')}</th>
              <th scope="col">{t('aColState')}</th>
              <th scope="col">{t('aColDetails')}</th>
            </tr>
          </thead>
          {rows.length > 0 && (
            <tbody>
              {rows.map((row) => {
                const cooling = coolingOf(row, now);
                return (
                  <tr key={row.destinationId}>
                    <td data-label={t('aColLabel')}>
                      <span lang={row.label ? 'und' : undefined}>{row.label ?? t('aNoLabel')}</span>
                      {row.lookalikeConfirmedAt && (
                        <>
                          <br />
                          <small>{t('aLookalikeChecked', { time: date(row.lookalikeConfirmedAt) })}</small>
                        </>
                      )}
                      {row.ownership && row.ownership.state !== 'none' && (
                        <>
                          <br />
                          <small data-testid="address-ownership">
                            {row.ownership.state === 'verified'
                              ? t('aOwnVerified', { time: date(row.ownership.validUntil ?? '') })
                              : t(OWNERSHIP_KEYS[row.ownership.state])}
                          </small>
                        </>
                      )}
                    </td>
                    <td data-label={t('aColKind')}>{row.kind === 'bank' ? t('aKindBank') : t('aKindCrypto')}</td>
                    <td lang="und" data-label={t('aColNetwork')}>
                      {row.assetId || row.network
                        ? [row.assetId, row.network, row.tag].filter((part) => part).join(' · ')
                        : t('aNotReturned')}
                    </td>
                    <td className="lt-num" lang="und" data-withdrawal-private data-label={t('aColAddress')}>
                      {shortenAddress(row.ref)}
                    </td>
                    <td data-label={t('aColAdded')}>{date(row.addedAt)}</td>
                    <td data-label={t('aColCooling')}>
                      {row.state === 'pending'
                        ? t('aCoolingAfterApproval')
                        : cooling.state === 'unset'
                          ? t('aCoolingUnset')
                          : t(cooling.state === 'ends' ? 'aCoolingEnds' : 'aCoolingEnded', { time: date(cooling.at) })}
                    </td>
                    <td data-label={t('aColState')}>
                      {row.state ? t(SAVED_STATE_WORDS[shownState(row.state, cooling.state)]) : t('aNotReturned')}
                    </td>
                    <td data-label={t('aColDetails')}>
                      {onUse && provable(row) ? (
                        <Button variant="ghost" onClick={() => onUse(row)}>
                          {t('aUse')}
                        </Button>
                      ) : null}
                      {onRename && row.state !== 'archived' ? (
                        <Button variant="ghost" onClick={() => onRename(row)}>
                          {t('aRename')}
                        </Button>
                      ) : null}
                      {onProve && provable(row) && row.ownership?.state !== 'verified' ? (
                        <Button variant="ghost" onClick={() => onProve(row)}>
                          {t('aProve')}
                        </Button>
                      ) : null}
                      {onRemove && row.state !== 'archived' ? (
                        <Button variant="ghost" onClick={() => onRemove(row)}>
                          {t('aRemove')}
                        </Button>
                      ) : null}
                      <details>
                        <summary>{t('aDetails')}</summary>
                        <p>
                          {t('aFullAddress')}:{' '}
                          <span lang="und" data-withdrawal-private className="withdrawal-address-full">
                            {row.ref}
                          </span>
                        </p>
                      </details>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          )}
        </table>
      </div>
      {rows.length === 0 && <EmptyState title={t('aEmptyTitle')}>{t('aEmptyBody')}</EmptyState>}
    </>
  );
}

export function AddressBook({
  resource,
  reload,
  now,
  onRename,
  onRemove,
  onProve,
  onUse,
}: {
  resource: Resource<readonly Destination[]>;
  reload: () => void;
  now?: number;
  onRename?: (row: Destination) => void;
  onRemove?: (row: Destination) => void;
  onProve?: (row: Destination) => void;
  onUse?: (row: Destination) => void;
}) {
  if (resource.status === 'loading') return <Loading />;
  if (resource.status === 'failed') return <Failure result={resource.failure} retry={reload} />;
  return <AddressTable rows={resource.data} now={now} onRename={onRename} onRemove={onRemove} onProve={onProve} onUse={onUse} />;
}

const lockRefusal = (code: string | undefined) =>
  code === 'bank.security_locked' || code === 'bank.security_lock_unavailable' || code === 'bank.security_lock_unset';

export function readinessWords(
  answer: DestinationReadiness,
  label: string,
  t: ReturnType<typeof withdrawalCopy.useCopy>['t'],
): { text: string; locked: boolean } {
  switch (answer.state) {
    case 'ready':
      return { text: t('aUseReady', { label }), locked: false };
    case 'cooling':
      return {
        text: answer.coolingOffEndsAt ? t('aUseCooling', { label, time: date(answer.coolingOffEndsAt) }) : t('aUseCoolingNoEnd', { label }),
        locked: false,
      };
    case 'cooling_unset':
      return { text: t('aUseCoolingUnset', { label }), locked: false };
    case 'blocked':
      return { text: t('aUseBlocked', { label }), locked: false };
    case 'approval_pending':
      return { text: t('aUseApproval', { label }), locked: false };
    case 'locked':
      return {
        text: `${t('aUseLocked')} ${answer.lockUnlocksAt ? t('aUseLockEnds', { time: date(answer.lockUnlocksAt) }) : t('aUseLockAsk')}`,
        locked: true,
      };
  }
}

function UseAddress({ row, onClose, onApproved }: { row: Destination; onClose: () => void; onApproved?: () => void }) {
  const { t } = withdrawalCopy.useCopy();
  const { api } = useSession();
  const readiness = useResource(
    () => api.call(BANK_RAMPS_DESTINATIONS_READINESS, { destinationId: row.destinationId }),
    `destination-readiness:${row.destinationId}`,
  );
  const answer: DestinationReadiness | null = readiness.resource.status === 'ready' ? readiness.resource.data : null;
  const failed = readiness.resource.status === 'failed' ? (readiness.resource.failure.code ?? '') : null;
  const [approvedHere, setApprovedHere] = useState(false);
  const problem = failed === null ? null : (moneyRefusalWords(failed) ?? t('aUseFailed'));
  const words = answer ? readinessWords(answer, row.label ?? shortenAddress(row.ref), t) : null;
  return (
    <div className="lt-stack" data-testid="address-use">
      {!answer && !problem && <p role="status">{t('aUseChecking')}</p>}
      {words && !approvedHere && <p role={answer?.state === 'ready' ? 'status' : 'alert'}>{words.text}</p>}
      {problem && <p role="alert">{problem}</p>}
      {answer?.state === 'approval_pending' && (
        <>
          <ApproveHere
            row={row}
            onApproved={() => {
              setApprovedHere(true);
              onApproved?.();
            }}
          />
          {!approvedHere && <ApprovalMail destinationId={row.destinationId} openUntil={answer.approvalLinkExpiresAt ?? null} />}
        </>
      )}
      <p>
        {words?.locked && (
          <a className="lt-button lt-button-secondary" href="/uc/safe">
            {t('aUseSecurity')}
          </a>
        )}
        <Button variant="ghost" onClick={onClose}>
          {t('aUseClose')}
        </Button>
      </p>
    </div>
  );
}

function approveHereWords(code: string | undefined, t: ReturnType<typeof withdrawalCopy.useCopy>['t']): string {
  switch (code) {
    case 'bank.address_approval_same_device':
      return t('aApproveHereSame');
    case 'bank.address_approval_device_unknown':
      return t('aApproveHereUnknown');
    case 'bank.address_approval_device_untrusted':
      return t('aApproveHereUntrusted');
    case 'bank.address_approval_device_unavailable':
      return t('aApproveHereUnavailable');
    case 'bank.address_approval_not_pending':
      return t('aApprovalNotPending');
    default:
      return moneyRefusalWords(code) ?? t('aApproveHereFailed');
  }
}

function ApproveHere({ row, onApproved }: { row: Destination; onApproved?: () => void }) {
  const { t } = withdrawalCopy.useCopy();
  const { api } = useSession();
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<Destination | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const answered = useRef<Destination | null>(null);
  const label = row.label ?? shortenAddress(row.ref);
  if (done) {
    return (
      <div className="lt-stack" data-testid="address-approve-here">
        <p role="status">
          {done.coolingOffEndsAt ? t('apDone', { label, time: date(done.coolingOffEndsAt) }) : t('apDoneNoTime', { label })}
        </p>
      </div>
    );
  }
  return (
    <div className="lt-stack" data-testid="address-approve-here">
      {refused && <p role="alert">{refused}</p>}
      <p>
        <Button
          variant="primary"
          onClick={() => {
            setRefused(null);
            setConfirming(true);
          }}
        >
          {t('aApproveHere')}
        </Button>
      </p>
      {confirming && (
        <WithdrawStepUp
          why={t('aApproveWhy')}
          run={async (bearer) => {
            const answer = await api.call(BANK_RAMPS_DESTINATIONS_APPROVAL_ON_DEVICE, { destinationId: row.destinationId }, { bearer });
            if (answer.ok) {
              answered.current = answer.data;
              return answer;
            }
            if (
              answer.code === 'bank.address_approval_same_device' ||
              answer.code === 'bank.address_approval_device_unknown' ||
              answer.code === 'bank.address_approval_device_untrusted'
            ) {
              setRefused(approveHereWords(answer.code, t));
              setConfirming(false);
            }
            return { ...answer, message: approveHereWords(answer.code, t) };
          }}
          onDone={() => {
            setConfirming(false);
            setDone(answered.current);
            onApproved?.();
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  );
}

function approvalMailWords(code: string | undefined, t: ReturnType<typeof withdrawalCopy.useCopy>['t']): string {
  switch (code) {
    case 'bank.address_approval_email_unproved':
      return t('aApprovalMailUnproved');
    case 'bank.address_approval_mail_unavailable':
      return t('aApprovalMailOff');
    case 'bank.address_approval_link_unset':
      return t('aApprovalLinkUnset');
    case 'bank.address_approval_not_pending':
      return t('aApprovalNotPending');
    default:
      return moneyRefusalWords(code) ?? t('aApprovalMailFailed');
  }
}

function ApprovalMail({ destinationId, openUntil }: { destinationId: string; openUntil: string | null }) {
  const { t } = withdrawalCopy.useCopy();
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const until = asked ?? openUntil;
  async function ask() {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await api.call(BANK_RAMPS_DESTINATIONS_APPROVAL_REQUEST_MAIL, { destinationId });
      if (answer.ok) setAsked(answer.data.expiresAt);
      else setProblem(approvalMailWords(answer.code, t));
    } catch {
      setProblem(t('aApprovalMailFailed'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="lt-stack" data-testid="address-approval-mail">
      {until && (
        <p role="status">{asked ? t('aApprovalMailAsked', { time: date(asked) }) : t('aUseApprovalOpen', { time: date(until) })}</p>
      )}
      {problem && <p role="alert">{problem}</p>}
      <p>
        <Button variant="secondary" onClick={() => void ask()} disabled={busy}>
          {until ? t('aApprovalMailAgain') : t('aApprovalMail')}
        </Button>
      </p>
    </div>
  );
}

type ProofOffer = { proofId: string; message: string; expiresAt: string };
type ProofStart = Promise<ApiResult<ProofOffer>>;

const startProof = (api: ApiClient, destinationId: string): ProofStart =>
  api.call(BANK_RAMPS_DESTINATIONS_OWNERSHIP_START, { destinationId });

function ProveOwnership({
  row,
  started,
  onProved,
  onClose,
}: {
  row: Destination;
  started: ProofStart;
  onProved: () => void;
  onClose: () => void;
}) {
  const { t } = withdrawalCopy.useCopy();
  const { api } = useSession();
  const [signature, setSignature] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setProblem] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [provedUntil, setProvedUntil] = useState<string | null>(null);
  const [ask, setAsk] = useState({ turn: 0, started });
  const asked = useResource(() => ask.started, `wallet-proof:${row.destinationId}:${ask.turn}`);
  const address = shortenAddress(row.ref);
  const words = (code: string | undefined) => {
    switch (code) {
      case 'bank.wallet_proof_wrong_signer':
        return t('aProveWrongSigner', { address });
      case 'bank.wallet_proof_signature_invalid':
        return t('aProveBadSignature');
      case 'bank.wallet_proof_expired':
        return t('aProveLapsed');
      case 'bank.wallet_proof_not_found':
        return t('aProveNotFound');
      case 'bank.wallet_proof_window_unset':
      case 'bank.wallet_proof_validity_unset':
        return t('aProveUnset');
      default:
        return moneyRefusalWords(code) ?? t('aProveFailed');
    }
  };
  const offer = asked.resource.status === 'ready' ? asked.resource.data : null;
  const problem = said ?? (asked.resource.status === 'failed' ? words(asked.resource.failure.code) : null);
  const [lapsed, setLapsed] = useState(false);
  const start = () => {
    setProblem(null);
    setLapsed(false);
    setSignature('');
    const again = startProof(api, row.destinationId);
    setAsk((current) => ({ turn: current.turn + 1, started: again }));
  };
  async function verify(event: FormEvent) {
    event.preventDefault();
    if (!offer || busy || !signature.trim()) return;
    setBusy(true);
    setProblem(null);
    try {
      const answer = await api.call(BANK_RAMPS_DESTINATIONS_OWNERSHIP_VERIFY, { proofId: offer.proofId, signature: signature.trim() });
      if (!answer.ok) {
        setProblem(words(answer.code));
        if (answer.code === 'bank.wallet_proof_expired') setLapsed(true);
        return;
      }
      setProvedUntil(answer.data.validUntil);
      onProved();
    } catch {
      setProblem(t('aProveFailed'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="lt-stack" data-testid="wallet-proof">
      <strong>{t('aProveTitle', { label: row.label ?? address })}</strong>
      <p>{t('aProveLead', { address })}</p>
      {!offer && !problem && <p role="status">{t('aProveStarting')}</p>}
      {offer && !provedUntil && !lapsed && (
        <form className="lt-stack" onSubmit={verify} noValidate>
          <TextArea
            label={t('aProveMessage')}
            readOnly
            value={offer.message}
            rows={6}
            lang="und"
            data-testid="wallet-proof-message"
            hint={t('aProveUntil', { time: date(offer.expiresAt) })}
          />
          <p>
            <Button
              variant="ghost"
              onClick={() => {
                void navigator.clipboard?.writeText(offer.message).then(
                  () => setCopied(true),
                  () => setCopied(false),
                );
              }}
            >
              {t('aProveCopy')}
            </Button>
            {copied && <small role="status"> {t('aProveCopied')}</small>}
          </p>
          <TextArea
            label={t('aProveSignature')}
            value={signature}
            onChange={(value) => {
              setSignature(value);
              setProblem(null);
            }}
            rows={3}
            lang="und"
            autoComplete="off"
            spellCheck={false}
            id="wallet-proof-signature"
            hint={t('aProveSignatureHint')}
          />
          <Button type="submit" variant="primary" disabled={busy || !signature.trim()}>
            {t('aProveSubmit')}
          </Button>
          {busy && <p role="status">{t('aProveChecking')}</p>}
        </form>
      )}
      {provedUntil && <p role="status">{t('aProveDone', { time: date(provedUntil) })}</p>}
      {problem && <p role="alert">{problem}</p>}
      <p>
        {lapsed && (
          <Button variant="secondary" onClick={start}>
            {t('aProveAgain')}
          </Button>
        )}
        <Button variant="ghost" onClick={onClose}>
          {t('aProveClose')}
        </Button>
      </p>
    </div>
  );
}

type Draft = { label: string; assetId: string; network: string; address: string; tag: string };
const EMPTY: Draft = { label: '', assetId: '', network: '', address: '', tag: '' };

function draftProblems(draft: Draft, assets: readonly WithdrawAsset[]) {
  const asset = assets.find((a) => a.assetId === draft.assetId);
  const label = checkLabel(draft.label.trim());
  const address = checkAddress(draft.address);
  return {
    label: label === 'ok' ? null : label === 'empty' ? ('aLabelHint' as const) : ('aLabelBad' as const),
    asset: asset ? null : ('aAssetPick' as const),
    network: asset && asset.networks.some((n) => n.networkId === draft.network) ? null : ('aNetworkPick' as const),
    address: address === 'ok' ? null : address === 'empty' ? ('aAddressEmpty' as const) : ('aAddressBad' as const),
    tag: checkTag(draft.tag) === 'ok' ? null : ('aTagBad' as const),
  };
}

function AddForm({ onSaved }: { onSaved: () => void }) {
  const { t } = withdrawalCopy.useCopy();
  const { api } = useSession();
  const networks = useBankRecord(BANK_RAMPS_DESTINATIONS_NETWORKS, undefined);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [tried, setTried] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkProblem, setCheckProblem] = useState<string | null>(null);
  const [checksumBad, setChecksumBad] = useState(false);
  const [lookalike, setLookalike] = useState<NonNullable<DestinationCheck['lookalike']> | null>(null);
  const [checked, setChecked] = useState(false);
  const [untickedShown, setUntickedShown] = useState(false);
  const typed = useRef('');
  if (networks.resource.status === 'loading') return <Loading />;
  if (networks.resource.status === 'failed') return <Failure result={networks.resource.failure} retry={networks.reload} />;
  const assets = networks.resource.data;
  if (assets.length === 0) return <EmptyState title={t('aNoAssetsTitle')}>{t('aNoAssetsBody')}</EmptyState>;
  const asset = assets.find((a) => a.assetId === draft.assetId);
  const local = draftProblems(draft, assets);
  const problems = { ...local, address: local.address ?? (checksumBad ? ('aAddressChecksum' as const) : null) };
  const shown = (key: keyof typeof problems) => (tried ? problems[key] : null);
  const set = (patch: Partial<Draft>) => {
    setSaved(null);
    setCheckProblem(null);
    if (patch.address !== undefined || patch.network !== undefined) {
      typed.current = `${(patch.address ?? draft.address).trim()}|${patch.network ?? draft.network}`;
      setChecksumBad(false);
      setLookalike(null);
      setChecked(false);
      setUntickedShown(false);
    }
    setDraft((before) => ({ ...before, ...patch }));
  };
  const input = {
    assetId: draft.assetId,
    network: draft.network,
    ref: draft.address.trim(),
    label: draft.label.trim(),
    ...(draft.tag ? { tag: draft.tag } : {}),
    ...(lookalike && checked ? { confirmLookalike: true } : {}),
  };
  async function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (checking || Object.values(local).some((p) => p !== null)) return;
    if (lookalike) {
      if (checked) setConfirming(true);
      else setUntickedShown(true);
      return;
    }
    const ref = input.ref;
    const asked = `${ref}|${input.network}`;
    typed.current = asked;
    setChecking(true);
    setCheckProblem(null);
    try {
      const answer = await api.call(BANK_RAMPS_DESTINATIONS_CHECK, { ref, network: input.network });
      if (typed.current !== asked) return;
      if (!answer.ok) {
        if (answer.code === 'bank.destination_sanctions_listed') setCheckProblem(t('aSanctionsListed'));
        else if (answer.code === 'bank.destination_sanctions_unset') setCheckProblem(t('aSanctionsUnset'));
        else setCheckProblem(moneyRefusalWords(answer.code) ?? t('aCheckFailed'));
        return;
      }
      if (answer.data.address !== 'ok') {
        setChecksumBad(answer.data.address === 'checksum_mismatch');
        if (answer.data.address === 'invalid') setCheckProblem(t('aAddressBad'));
        return;
      }
      if (answer.data.fraudListed) {
        setCheckProblem(t('aFraudListed'));
        return;
      }
      if (answer.data.lookalike) {
        setLookalike(answer.data.lookalike);
        return;
      }
      setConfirming(true);
    } catch {
      if (typed.current === asked) setCheckProblem(t('aCheckFailed'));
    } finally {
      setChecking(false);
    }
  }
  return (
    <>
      <form className="lt-stack" onSubmit={submit} noValidate aria-label={t('aAddTitle')}>
        <Field
          label={t('aLabel')}
          value={draft.label}
          onChange={(event) => set({ label: event.target.value })}
          autoComplete="off"
          hint={<span id="address-label-hint">{t('aLabelHint')}</span>}
          error={
            shown('label') ? (
              <span id="address-label-hint" role="alert">
                {t(shown('label')!)}
              </span>
            ) : undefined
          }
        />
        <Select
          label={t('aAsset')}
          value={draft.assetId}
          onChange={(value) => {
            const next = assets.find((a) => a.assetId === value);
            set({ assetId: value, network: next?.defaultNetworkId ?? next?.networks[0]?.networkId ?? '' });
          }}
          aria-invalid={shown('asset') ? true : undefined}
          options={[{ value: '', label: t('aAssetAny') }, ...assets.map((a) => a.assetId)]}
          hint={shown('asset') ? <span role="alert">{t('aAssetPick')}</span> : undefined}
        />
        <Select
          label={t('aNetwork')}
          value={draft.network}
          onChange={(value) => set({ network: value })}
          disabled={!asset}
          aria-invalid={shown('network') ? true : undefined}
          aria-describedby="address-network-hint"
          options={[
            ...(asset ? [] : [{ value: '', label: t('aNetworkFirst') }]),
            ...(asset?.networks.map((n) => ({ value: n.networkId, label: n.label })) ?? []),
          ]}
          hint={<span id="address-network-hint">{t('aNetworkHint')}</span>}
        />
        <Field
          label={t('aAddress')}
          value={draft.address}
          onChange={(event) => set({ address: event.target.value })}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          hint={<span id="address-hint">{t('aAddressHint')}</span>}
          error={
            shown('address') ? (
              <span id="address-hint" role="alert">
                {t(shown('address')!)}
              </span>
            ) : undefined
          }
        />
        <Field
          label={t('aTag')}
          value={draft.tag}
          onChange={(event) => set({ tag: event.target.value })}
          autoComplete="off"
          hint={<span id="address-tag-hint">{t('aTagHint')}</span>}
          error={
            shown('tag') ? (
              <span id="address-tag-hint" role="alert">
                {t(shown('tag')!)}
              </span>
            ) : undefined
          }
        />
        {lookalike && (
          <div className="lt-stack" role="alert" data-testid="address-lookalike">
            <strong>{t('aLookalikeTitle')}</strong>
            <p>
              {lookalike.label
                ? t('aLookalikeBody', { saved: lookalike.label, address: lookalike.refMasked })
                : t('aLookalikeBodyUnnamed', { address: lookalike.refMasked })}
            </p>
            <Checkbox
              className="money-check"
              checked={checked}
              onCheckedChange={(next) => {
                setChecked(next);
                setUntickedShown(false);
              }}
            >
              {t('aLookalikeConfirm')}
            </Checkbox>
            {untickedShown && !checked && <small role="alert">{t('aLookalikeUnticked')}</small>}
          </div>
        )}
        <p>{t('aSaveNote')}</p>
        <Button type="submit" variant="primary" disabled={checking}>
          {t('aSave')}
        </Button>
        {checking && <p role="status">{t('aChecking')}</p>}
        {checkProblem && <p role="alert">{checkProblem}</p>}
        {saved && <p role="status">{t('aSaved', { label: saved })}</p>}
      </form>
      {confirming && (
        <WithdrawStepUp
          why={t('aSaveWhy')}
          run={async (token) => {
            const answer = await api.call(BANK_RAMPS_DESTINATIONS_SAVE, input, { bearer: token });
            if (!answer.ok && answer.code === 'bank.address_lookalike') return { ...answer, message: t('aLookalikeRefused') };
            if (!answer.ok && answer.code === 'bank.address_checksum_mismatch') return { ...answer, message: t('aAddressChecksum') };
            if (!answer.ok && answer.code === 'bank.destination_fraud_listed') return { ...answer, message: t('aFraudListed') };
            if (!answer.ok && answer.code === 'bank.destination_sanctions_listed') return { ...answer, message: t('aSanctionsListed') };
            if (!answer.ok && answer.code === 'bank.destination_sanctions_unset') return { ...answer, message: t('aSanctionsUnset') };
            return !answer.ok && lockRefusal(answer.code) ? { ...answer, message: moneyRefusalWords(answer.code)! } : answer;
          }}
          onDone={() => {
            setConfirming(false);
            setSaved(input.label);
            setDraft(EMPTY);
            setTried(false);
            setLookalike(null);
            setChecked(false);
            onSaved();
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </>
  );
}

export function WithdrawalAddresses({ open }: { open?: (spec: ActionSpec) => void } = {}) {
  const { t } = withdrawalCopy.useCopy();
  const { api } = useSession();
  const book = useBankRecord(BANK_RAMPS_DESTINATIONS_LIST, undefined);
  const [removing, setRemoving] = useState<Destination | null>(null);
  const [removed, setRemoved] = useState<string | null>(null);
  const [proving, setProving] = useState<{ row: Destination; started: ProofStart } | null>(null);
  const [using, setUsing] = useState<Destination | null>(null);
  const rename = open
    ? (row: Destination) =>
        open({
          title: t('aRenameTitle'),
          record: BANK_RAMPS_DESTINATIONS_RENAME,
          facts: [[t('aRenameAddress'), shortenAddress(row.ref)]],
          initial: { label: row.label ?? '' },
          fields: [
            {
              name: 'label',
              label: t('aLabel'),
              validate: (value) => (checkLabel(value.trim()) === 'ok' ? null : t('aLabelHint')),
            },
          ],
          notes: [t('aRenameNote')],
          input: (values) => ({ destinationId: row.destinationId, label: values.label!.trim() }),
          verifyOutcome: (data, input) => (data as { destinationId?: string; label?: string | null }).label === input.label,
          submit: t('aRenameSubmit'),
        })
    : undefined;
  return (
    <Page eyebrow={t('aEyebrow')} title={t('aTitle')} description={t('aLead')}>
      <div className="withdrawal-page bd-stack">
        <DepthPanel title={t('aTableTitle')}>
          <AddressBook
            resource={book.resource}
            reload={book.reload}
            onRename={rename}
            onRemove={(row) => {
              setRemoved(null);
              setRemoving(row);
            }}
            onProve={(row) => setProving({ row, started: startProof(api, row.destinationId) })}
            onUse={(row) => setUsing(row)}
          />
          {using && <UseAddress key={using.destinationId} row={using} onClose={() => setUsing(null)} onApproved={book.reload} />}
          {removed && <p role="status">{t('aRemoved', { label: removed })}</p>}
          {proving && (
            <ProveOwnership
              key={proving.row.destinationId}
              row={proving.row}
              started={proving.started}
              onProved={book.reload}
              onClose={() => setProving(null)}
            />
          )}
        </DepthPanel>
        <DepthPanel title={t('aAddTitle')}>
          <AddForm onSaved={book.reload} />
        </DepthPanel>
        {removing && (
          <WithdrawStepUp
            why={t('aRemoveWhy', { address: shortenAddress(removing.ref) })}
            run={(token) =>
              api.call(
                BANK_RAMPS_DESTINATIONS_REMOVE,
                { destinationId: removing.destinationId, idempotencyKey: `destination-remove:${removing.destinationId}` },
                { bearer: token },
              )
            }
            onDone={() => {
              setRemoved(removing.label ?? shortenAddress(removing.ref));
              if (using?.destinationId === removing.destinationId) setUsing(null);
              setRemoving(null);
              book.reload();
            }}
            onCancel={() => setRemoving(null)}
          />
        )}
        <p>
          <a className="text-link" href="/uc/withdraw">
            {t('aBack')} ↗
          </a>
        </p>
      </div>
    </Page>
  );
}
