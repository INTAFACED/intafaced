import { useMemo, useRef, useState, type ReactNode } from 'react';
import { Fail, Fields, FileField, Key, Sheet, Skel, TextAreaField } from '@intafaced/ui/app';
import { useDataEnv, useSource } from '../../data/hooks';
import { refusalCopy } from '../../data';
import type { Loadable } from '../../data/types';
import type { ApiResult } from '../../shared/api';
import { useFocusTrap } from '../../shared/focus-trap';
import { snapshotTime } from './fee-tier';
import { feeTierCopy } from './fee-tier-copy';
import {
  sendVipApplication,
  sizeName,
  typeName,
  vipApplicationsFetcher,
  type VipApplication,
  type VipApplications,
} from './vip-application';

const SOURCE_KEY = 'vip-applications';
const FORM_ID = 'vip-apply-form';

export function VipApply({ onClose, details }: { onClose: () => void; details?: ReactNode }) {
  const env = useDataEnv();
  const source = useMemo(
    () =>
      env.poller.source<VipApplications>(SOURCE_KEY, vipApplicationsFetcher(env.api), {
        intervalMs: 30_000,
      }),
    [env],
  );
  const load = useSource(source);
  return (
    <VipApplyView
      load={load}
      onClose={onClose}
      details={details}
      send={async (file, note, after) => {
        const result = await sendVipApplication(
          env.api,
          { name: file.name, type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) },
          note,
          after,
        );
        env.poller.refresh(SOURCE_KEY);
        return result;
      }}
    />
  );
}

type Sent = ApiResult<{ application: VipApplication }>;
type Send = (file: File, note: string, after: string) => Promise<Sent>;
type Copy = ReturnType<typeof feeTierCopy.useCopy>;

function refusedLine(copy: Copy, result: Extract<Sent, { ok: false }>, file: File, rules: NonNullable<VipApplications['rules']>): string {
  const types = rules.proofTypes.map(typeName).join(', ');
  switch (result.code) {
    case 'vip.file_type_unsupported':
      return copy.t('vipRefused_file_type_unsupported', {
        type: file.type ? typeName(file.type) : file.name,
        types,
      });
    case 'vip.file_not_its_type':
      return copy.t('vipRefused_file_not_its_type', { type: typeName(file.type), types });
    case 'vip.file_too_large':
      return copy.t('vipRefused_file_too_large', { size: sizeName(rules.maxBytes) });
    case 'vip.file_empty':
      return copy.t('vipRefused_file_empty');
    case 'vip.application_unset':
      return copy.t('vipRefused_application_unset');
    case 'vip.proof_key_unset':
      return copy.t('vipRefused_proof_key_unset');
    case 'vip.application_open':
      return copy.t('vipRefused_application_open');
    case 'vip.request_invalid':
      return copy.t('vipRefused_request_invalid');
    case 'vip.file_invalid':
      return copy.t('vipRefused_file_invalid');
    case 'vip.request_reused':
      return copy.t('vipRefused_request_reused');
    default:
      if (result.status === 413) return copy.t('vipRefused_upload_too_large');
      if (result.reason === 'uncertain' || result.reason === 'unreachable') return copy.t('vipUncertain');
      return copy.t('vipRefused_other', { message: result.message });
  }
}

function VipApplyView({
  load,
  send,
  onClose,
  details,
}: {
  load: Loadable<VipApplications>;
  send: Send;
  onClose: () => void;
  details?: ReactNode;
}) {
  const copy = feeTierCopy.useCopy();
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<{ ok: boolean; text: string } | null>(null);
  const data = load.status === 'ready' ? load.data : null;
  const rules = data?.rules ?? null;
  const waiting = data?.applications.some((application) => application.status === 'pending') ?? false;
  const after = data?.applications[0]?.id ?? 'none';

  const pane = useRef<HTMLDivElement>(null);
  useFocusTrap(pane, true, onClose, '[role="dialog"] button');

  const submit = async () => {
    if (!file || !rules || busy) return;
    if (file.size > rules.maxBytes) {
      setLine({
        ok: false,
        text: copy.t('vipRefused_file_too_large', { size: sizeName(rules.maxBytes) }),
      });
      return;
    }
    if (file.name.trim().length > 200) {
      setLine({ ok: false, text: copy.t('vipRefused_name_too_long') });
      return;
    }
    setBusy(true);
    setLine(null);
    try {
      const result = await send(file, note, after);
      if (result.ok && result.data.application.status !== 'pending') {
        const status = copy.t(`vipStatus_${result.data.application.status}` as const);
        setLine({ ok: false, text: copy.t('vipEarlier', { status }) });
      } else if (result.ok) {
        setLine({
          ok: true,
          text: copy.t('vipSent', { file: result.data.application.proof.fileName }),
        });
        setFile(null);
        setNote('');
      } else {
        setLine({ ok: false, text: refusedLine(copy, result, file, rules) });
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div data-tier-page="vip-apply" ref={pane} tabIndex={-1}>
      <Sheet
        title={copy.t('vipTitle')}
        onClose={onClose}
        wide={Boolean(details)}
        foot={
          rules && !waiting && file ? (
            <Key variant="lime" type="submit" form={FORM_ID} aria-disabled={busy || undefined} aria-busy={busy || undefined}>
              {busy ? copy.t('vipSending') : copy.t('vipSend')}
            </Key>
          ) : undefined
        }
      >
        <p className="app-label app-t2">{copy.t('vipLead')}</p>
        {load.status === 'loading' ? <Skel rows={2} label={copy.t('vipLoading')} /> : null}
        {load.status === 'error' ? (
          <Fail
            icon="refresh"
            name={copy.t('vipLoadFailed')}
            action={
              <Key variant="grey" onClick={load.retry}>
                {copy.t('retry')}
              </Key>
            }
          />
        ) : null}
        {load.status === 'refused' ? <Fail name={refusalCopy(load.code).title} /> : null}
        {data && !rules ? (
          <p className="app-label app-t2" data-vip="not-open">
            {data.closed === 'vip.proof_key_unset' ? copy.t('vipNotOpenKey') : copy.t('vipNotOpen')}
          </p>
        ) : null}
        {rules ? (
          <p className="app-label app-t2" id="vip-apply-rules" data-vip="rules">
            {copy.t('vipRules', {
              types: rules.proofTypes.map(typeName).join(', '),
              size: sizeName(rules.maxBytes),
            })}
          </p>
        ) : null}
        {rules && waiting ? (
          <p className="app-label app-t2" role="status" data-vip="waiting">
            {copy.t('vipWaiting')}
          </p>
        ) : null}
        {rules && !waiting ? (
          <form
            id={FORM_ID}
            data-vip="form"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <Fields>
              <FileField
                label={copy.t('vipFileLabel')}
                accept={rules.proofTypes.join(',')}
                bad={Boolean(line && !line.ok)}
                aria-describedby={line && !line.ok ? 'vip-apply-rules vip-apply-result' : 'vip-apply-rules'}
                aria-invalid={line && !line.ok ? true : undefined}
                onChange={(event) => {
                  setFile(event.target.files?.[0] ?? null);
                  setLine(null);
                }}
              />
              <TextAreaField
                label={copy.t('vipNoteLabel')}
                value={note}
                maxLength={1000}
                rows={3}
                onChange={(event) => setNote(event.target.value)}
              />
            </Fields>
          </form>
        ) : null}
        {line ? (
          <p
            id="vip-apply-result"
            className="app-label app-t2"
            role={line.ok ? 'status' : 'alert'}
            data-vip-result={line.ok ? 'sent' : 'refused'}
          >
            {line.text}
          </p>
        ) : null}
        {data ? (
          <>
            <h3 className="app-label">{copy.t('vipYoursTitle')}</h3>
            {data.applications.length === 0 ? (
              <p className="app-label app-t2" data-vip="none">
                {copy.t('vipNone')}
              </p>
            ) : (
              <div className="app-feetable">
                <table className="app-table" aria-label={copy.t('vipYoursTitle')}>
                  <thead>
                    <tr>
                      <th scope="col">{copy.t('colSent')}</th>
                      <th scope="col">{copy.t('colFile')}</th>
                      <th scope="col">{copy.t('colStatus')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.applications.map((application) => (
                      <tr key={application.id} data-vip-application={application.status}>
                        <th scope="row">{snapshotTime(application.createdAt)}</th>
                        <td>
                          {application.proof.fileName} ({typeName(application.proof.contentType)}, {sizeName(application.proof.byteLength)})
                        </td>
                        <td>{copy.t(`vipStatus_${application.status}` as const)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : null}
        {details}
      </Sheet>
    </div>
  );
}
