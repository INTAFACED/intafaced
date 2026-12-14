import { useRef, useState } from 'react';
import { type KycPoaRead, type KycPoaSubmission } from '@intafaced/contracts/identity-kyc-poa';
import type { ApiResult } from '../../shared/api';
import { base64Of, kib, localToday } from '../../shared/file-base64';
import { useSession } from '../session';
import { useResource } from '../../shared/resource';
import { ChooseField, FileField, Key, TextField } from '@intafaced/ui/app';
import { Failure, Loading } from './app-parts';
import { verificationPoaCopy as copy } from './verification-poa-copy';
import { IDENTITY_KYC_PROOF_OF_ADDRESS_READ, IDENTITY_KYC_PROOF_OF_ADDRESS_SUBMIT } from '@intafaced/contracts/identity-kyc-procedures';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type Problem = { kind: 'copy'; text: string; code?: string } | { kind: 'failure'; result: Refusal };
const statusKey = { submitted: 'statusSubmitted', accepted: 'statusAccepted', rejected: 'statusRejected' } as const;

export function VerificationProofOfAddress({
  recordsKey,
  disabled,
  inSheet = false,
}: {
  recordsKey: string;
  disabled: boolean;
  inSheet?: boolean;
}) {
  const { api, userId } = useSession();
  const { t, Copy } = copy.useCopy();
  const [country, setCountry] = useState<string | null>(null);
  const chosen = country && /^[A-Z]{2}$/.test(country) ? country : undefined;
  const { resource, reload } = useResource(
    (signal) => api.call(IDENTITY_KYC_PROOF_OF_ADDRESS_READ, chosen ? { country: chosen } : {}, { signal }),
    `verification-poa:${userId}:${recordsKey}:${chosen ?? ''}`,
  );
  const [type, setType] = useState('');
  const [issuedOn, setIssuedOn] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [sent, setSent] = useState<KycPoaSubmission | null>(null);
  const owner = `${userId}:${recordsKey}`;
  const last = useRef<{ owner: string; data: KycPoaRead } | null>(null);
  if (resource.status === 'ready') last.current = { owner, data: resource.data };

  const body = () => {
    const data = resource.status === 'ready' ? resource.data : last.current?.owner === owner ? last.current.data : null;
    if (resource.status === 'failed' && !data)
      return (
        <>
          <h3>
            <Copy k="failedTitle" />
          </h3>
          <Failure result={resource.failure} retry={reload} />
        </>
      );
    if (!data) return <Loading />;
    const rereadFailed = resource.status === 'failed' ? resource.failure : null;
    const { requested, residence, maxAgeDays, documents, latest, uploadCaps } = data;
    const reading = resource.status === 'loading';
    if (!requested)
      return (
        <p className="app-label app-t2" data-testid="verification__poa-state" data-state="not-requested">
          <Copy k="notRequested" />
        </p>
      );
    const shownCountry = country ?? residence ?? '';
    const refused = (result: Refusal) => {
      switch (result.code) {
        case 'kyc.poa_too_old':
          return setProblem({ kind: 'copy', code: result.code, text: t('tooOld', { days: String(maxAgeDays ?? '') }) });
        case 'kyc.poa_pending':
          return setProblem({ kind: 'copy', code: result.code, text: t('pending') });
        case 'kyc.poa_type_refused':
          return setProblem({ kind: 'copy', code: result.code, text: t('typeRefused') });
        case 'kyc.poa_date_invalid':
          return setProblem({ kind: 'copy', code: result.code, text: t('dateInvalid') });
        case 'kyc.poa_types_unset':
          return setProblem({ kind: 'copy', code: result.code, text: t('unpublished', { country: shownCountry }) });
        case 'kyc.poa_type_unlisted':
          return setProblem({ kind: 'copy', code: result.code, text: t('typeUnlisted', { country: shownCountry }) });
        case 'kyc.poa_rule_unset':
          return setProblem({ kind: 'copy', code: result.code, text: t('ruleUnset') });
        case 'kyc.upload_caps_unset':
          return setProblem({ kind: 'copy', code: result.code, text: t('capsUnset') });
        case 'kyc.upload_too_large':
          return setProblem({
            kind: 'copy',
            code: result.code,
            text: uploadCaps ? t('overCap', { kib: String(kib(uploadCaps.maxBytes)) }) : t('capsUnset'),
          });
        case 'kyc.upload_type':
          return setProblem({
            kind: 'copy',
            code: result.code,
            text: uploadCaps ? t('wrongType', { types: uploadCaps.contentTypes.join(', ') }) : t('capsUnset'),
          });
        default:
          return setProblem({ kind: 'failure', result });
      }
    };
    const send = async () => {
      if (!file || !uploadCaps) return;
      if (file.size === 0) return setProblem({ kind: 'copy', text: t('emptyFile') });
      if (file.size > uploadCaps.maxBytes)
        return setProblem({ kind: 'copy', text: t('tooLarge', { size: String(kib(file.size)), kib: String(kib(uploadCaps.maxBytes)) }) });
      if (!uploadCaps.contentTypes.includes(file.type.toLowerCase()))
        return setProblem({ kind: 'copy', text: t('wrongType', { types: uploadCaps.contentTypes.join(', ') }) });
      setBusy(true);
      setProblem(null);
      setSent(null);
      try {
        let bytesBase64: string;
        try {
          bytesBase64 = await base64Of(file);
        } catch {
          return setProblem({ kind: 'copy', text: t('unreadable') });
        }
        const answer = await api.call(IDENTITY_KYC_PROOF_OF_ADDRESS_SUBMIT, {
          type,
          country: shownCountry,
          issuedOn,
          contentType: file.type,
          bytesBase64,
        });
        if (!answer.ok) return refused(answer);
        setSent(answer.data);
        reload();
      } finally {
        setBusy(false);
      }
    };
    return (
      <div className="app-stack app-stack--col">
        {rereadFailed && <Failure result={rereadFailed} retry={reload} />}
        <p data-testid="verification__poa-rule" data-max-age-days={maxAgeDays ?? ''}>
          {maxAgeDays ? <Copy k="rule" params={{ days: String(maxAgeDays) }} /> : <Copy k="ruleUnset" />}
        </p>
        {residence && (
          <p className="app-label app-t2">
            <Copy k="residence" params={{ country: residence }} />
          </p>
        )}
        {latest && (
          <p data-testid="verification__poa-latest" data-status={latest.status} data-mismatch={latest.countryMismatch}>
            <Copy
              k="latest"
              params={{
                type: latest.label ?? latest.type,
                country: latest.country,
                issuedOn: latest.issuedOn,
                status: t(statusKey[latest.status]),
              }}
            />
          </p>
        )}
        {latest?.status === 'submitted' && (
          <p className="app-label app-t2" data-testid="verification__poa-one-at-a-time">
            <Copy k="oneAtATime" />
          </p>
        )}
        <form
          className="app-stack app-stack--col"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <TextField
            label={t('countryField')}
            formName="poa-country"
            required
            maxLength={2}
            pattern="[a-zA-Z]{2}"
            value={shownCountry}
            disabled={busy}
            hint={t('countryHint')}
            onChange={(event) => {
              setType('');
              setProblem(null);
              setCountry(event.target.value.trim().toUpperCase());
            }}
          />
          <div data-testid="verification__poa-documents" data-published={documents.published} data-country={documents.country ?? ''}>
            {!documents.published ? (
              <p>
                <Copy k="unpublished" params={{ country: shownCountry || '—' }} />
              </p>
            ) : (
              <>
                <h3 className="app-head">
                  <Copy k="accepted" />
                </h3>
                <ul data-testid="verification__poa-accepted">
                  {documents.accepted.map((row) => (
                    <li key={row.type}>{row.label}</li>
                  ))}
                </ul>
                {documents.rejected.length > 0 && (
                  <>
                    <h3 className="app-head">
                      <Copy k="refused" />
                    </h3>
                    <ul data-testid="verification__poa-refused">
                      {documents.rejected.map((row) => (
                        <li key={row.type}>{row.label}</li>
                      ))}
                    </ul>
                  </>
                )}
              </>
            )}
          </div>
          {documents.published && (
            <ChooseField
              label={<Copy k="typeField" />}
              required
              value={documents.accepted.some((row) => row.type === type) ? type : ''}
              disabled={busy || reading}
              onChange={setType}
              options={[
                { value: '', label: '', disabled: true },
                ...documents.accepted.map((row) => ({ value: row.type, label: row.label })),
              ]}
            />
          )}
          <TextField
            label={t('issuedOnField')}
            formName="poa-issued-on"
            type="date"
            required
            max={localToday()}
            value={issuedOn}
            disabled={busy}
            hint={t('issuedOnHint')}
            onChange={(event) => setIssuedOn(event.target.value)}
          />
          {uploadCaps ? (
            <FileField
              label={t('fileField')}
              name="poa-file"
              accept={uploadCaps.contentTypes.join(',')}
              required
              disabled={busy}
              hint={t('fileHint', { types: uploadCaps.contentTypes.join(', '), kib: String(kib(uploadCaps.maxBytes)) })}
              onChange={(event) => {
                setProblem(null);
                setFile(event.target.files?.[0] ?? null);
              }}
            />
          ) : (
            <p>
              <Copy k="capsUnset" />
            </p>
          )}
          <Key
            variant="lime"
            type="submit"
            disabled={disabled || busy || reading || !file || !uploadCaps || !documents.accepted.some((row) => row.type === type)}
          >
            <Copy k={busy ? 'sending' : 'send'} />
          </Key>
        </form>
        {sent && (
          <div role="status" data-testid="verification__poa-sent">
            <p>
              <Copy k="sent" />
            </p>
            {sent.countryMismatch && residence && (
              <p data-testid="verification__poa-mismatch">
                <Copy k="mismatch" params={{ country: sent.country, residence }} />
              </p>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <section
      className="app-stack app-stack--col"
      aria-labelledby={inSheet ? undefined : 'verification-poa-title'}
      aria-label={inSheet ? t('title') : undefined}
      data-testid="verification__poa"
    >
      {!inSheet && (
        <h2 className="app-head" id="verification-poa-title">
          <Copy k="title" />
        </h2>
      )}
      <p className="app-label app-t2">
        <Copy k="intro" />
      </p>
      {body()}
      {problem && (
        <div role="alert" data-testid="verification__poa-problem" data-code={problem.kind === 'copy' ? problem.code : problem.result.code}>
          {problem.kind === 'copy' ? <p>{problem.text}</p> : <Failure result={problem.result} />}
        </div>
      )}
    </section>
  );
}
