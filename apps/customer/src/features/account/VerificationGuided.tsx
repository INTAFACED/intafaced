import { useState, type FormEvent, type ReactNode } from 'react';
import type { JsonValue } from '@intafaced/contracts/procedure-strict-schema';
import {
  KYC_PROFILE_STEPS,
  kycProfileDraftExactSchema,
  type KycProfileDraft,
  type KycProfileFieldStep,
  type KycProfileFields,
  type KycProfileStep,
  type KycProfileUploadCaps,
} from '@intafaced/contracts/identity-kyc-profile';
import {
  IDENTITY_KYC_DOCUMENT_TYPES_READ,
  IDENTITY_KYC_PROFILE_READ,
  IDENTITY_KYC_PROFILE_START,
  IDENTITY_KYC_PROFILE_SUBMIT,
  IDENTITY_KYC_PROFILE_UPLOAD,
} from '@intafaced/contracts/identity-kyc-profile-procedures';
import type { ApiResult } from '../../shared/api';
import { base64Of, kib } from '../../shared/file-base64';
import { useSession } from '../session';
import { useResource } from '../../shared/resource';
import { Failure, Loading } from './kit-parts';
import {
  ChooseField,
  FileField,
  Key,
  Mark,
  Panel,
  PFoot,
  PLine,
  Row,
  Sheet,
  Skel,
  StatusWord,
  TextField,
  useAppProduct,
} from '@intafaced/ui/app';
import { verificationPageCopy as pageCopy } from './verification-page-copy';
import { verificationGuidedCopy as copy } from './verification-guided-copy';
import { callAs } from '../../shared/api';
import { IDENTITY_KYC_PROFILE_SAVE_STEP } from '@intafaced/contracts/identity-kyc-procedures';

type Tier = KycProfileDraft['tier'];
type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type Problem = { kind: 'copy'; text: string } | { kind: 'failure'; result: Refusal };

export function VerificationGuided({
  tier,
  disabled,
  onSent,
  sheet,
  onSheet,
  selfie,
  forLevel,
}: {
  tier: Tier;
  disabled: boolean;
  onSent: () => void;
  sheet: boolean;
  onSheet: (open: boolean) => void;
  selfie?: ReactNode;
  forLevel?: string;
}) {
  const { api, userId } = useSession();
  const { t, Copy } = copy.useCopy();
  const page = pageCopy.useCopy();
  const { resource, reload } = useResource(
    (signal) => api.call(IDENTITY_KYC_PROFILE_READ, undefined, { signal }),
    `verification-guided:${userId}`,
  );
  const [view, setView] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [sent, setSent] = useState(false);

  function refused(result: Refusal, caps: KycProfileUploadCaps | null) {
    switch (result.code) {
      case 'kyc.profile_version':
      case 'kyc.profile_sent':
      case 'kyc.profile_none':
        setProblem({ kind: 'copy', text: t('changed') });
        return reload();
      case 'kyc.upload_too_large':
        return setProblem({ kind: 'copy', text: caps ? t('overCap', { kib: String(kib(caps.maxBytes)) }) : t('capsUnset') });
      case 'kyc.upload_type':
        return setProblem({ kind: 'copy', text: caps ? t('wrongType', { types: caps.contentTypes.join(', ') }) : t('capsUnset') });
      case 'kyc.upload_caps_unset':
        return setProblem({ kind: 'copy', text: t('capsUnset') });
      case 'kyc.profile_request_open':
        return setProblem({ kind: 'copy', text: t('requestOpen') });
      case 'kyc.document_types_unset':
        return setProblem({ kind: 'copy', text: t('typesUnset') });
      case 'kyc.document_type_unlisted':
        return setProblem({ kind: 'copy', text: t('typeUnlisted') });
      case 'kyc.profile_incomplete':
        return setProblem({ kind: 'copy', text: t('incomplete') });
      case 'kyc.profile_invalid':
        return setProblem({ kind: 'copy', text: t('invalid') });
      default:
        return setProblem({ kind: 'failure', result });
    }
  }

  async function run<T>(call: () => Promise<ApiResult<T>>, caps: KycProfileUploadCaps | null, done?: () => void) {
    setBusy(true);
    setProblem(null);
    try {
      let answer: ApiResult<T>;
      try {
        answer = await call();
      } catch {
        return setProblem({ kind: 'copy', text: t('unreadable') });
      }
      if (!answer.ok) return refused(answer, caps);
      setView(null);
      reload();
      done?.();
    } finally {
      setBusy(false);
    }
  }

  const body = () => {
    if (resource.status === 'loading') return <Loading />;
    if (resource.status === 'failed')
      return (
        <>
          <h3>
            <Copy k="failedTitle" />
          </h3>
          <Failure result={resource.failure} retry={reload} />
        </>
      );
    const { draft, unreadableDraft, uploadCaps, documentCheck } = resource.data;
    const open = draft && !draft.recordId ? draft : null;
    if (!open)
      return (
        <div className="lt-stack">
          {draft?.recordId && sent && (
            <p role="status" data-testid="verification__guided-sent">
              <Copy k="sent" />
            </p>
          )}
          {unreadableDraft && (
            <p data-testid="verification__guided-unreadable">
              <Copy k="draftUnreadable" />
            </p>
          )}
          {documentCheck === 'not_connected' && (
            <p className="lt-muted" data-testid="verification__guided-manual">
              <Copy k="manualReview" />
            </p>
          )}
          <p className="app-label app-t2">
            <Copy k="startLevel" params={{ level: t(tier) }} />
          </p>
          <Key
            variant="lime"
            disabled={disabled || busy}
            onClick={() => {
              setSent(false);
              void run(() => api.call(IDENTITY_KYC_PROFILE_START, { tier }), uploadCaps);
            }}
          >
            <Copy k={draft?.recordId ? 'again' : 'start'} />
          </Key>
        </div>
      );
    const shown = Math.min(view ?? open.step, open.step);
    const name = (n: number) => t(KYC_PROFILE_STEPS[n - 1]!);
    return (
      <div className="lt-stack">
        <p className="lt-muted" data-testid="verification__guided-level" data-level={open.tier}>
          <Copy k="startLevel" params={{ level: t(open.tier) }} />
          {open.tier !== tier && (
            <>
              {' '}
              <Key
                variant="quiet"
                disabled={busy || disabled}
                onClick={() => void run(() => api.call(IDENTITY_KYC_PROFILE_START, { tier }), uploadCaps)}
              >
                <Copy k="switchLevel" params={{ level: t(tier) }} />
              </Key>
            </>
          )}
        </p>
        {open.step > 1 && (
          <p data-testid="verification__guided-resume" data-step={open.step}>
            <Copy k="resume" params={{ step: String(open.step), name: name(open.step) }} />
          </p>
        )}
        <ol className="app-rows" data-testid="verification__guided-steps" aria-label={t('stepsLabel')}>
          {KYC_PROFILE_STEPS.map((step, i) => (
            <li key={step} data-step={step} aria-current={i + 1 === shown ? 'step' : undefined}>
              <Row
                size="one"
                lead={<Mark done={i + 1 < open.step} n={i + 1 < open.step ? undefined : i + 1} />}
                name={`${i + 1}. ${t(step)}`}
                {...(i + 1 <= open.step && !busy ? { onPress: () => setView(i + 1) } : {})}
              />
            </li>
          ))}
        </ol>
        <h3 className="app-head">
          <Copy k="stepOf" params={{ step: String(shown) }} /> · {name(shown)}
        </h3>
        <GuidedStep
          key={`${open.version}:${shown}`}
          step={KYC_PROFILE_STEPS[shown - 1]!}
          draft={open}
          caps={uploadCaps}
          busy={busy || disabled}
          onProblem={setProblem}
          onSave={(step, fields) =>
            void run(
              () => callAs(api, IDENTITY_KYC_PROFILE_SAVE_STEP, { step, version: open.version, fields }, kycProfileDraftExactSchema),
              uploadCaps,
            )
          }
          onUpload={(file) =>
            void run(
              async () =>
                api.call(IDENTITY_KYC_PROFILE_UPLOAD, {
                  version: open.version,
                  contentType: file.type,
                  bytesBase64: await base64Of(file),
                }),
              uploadCaps,
            )
          }
          onSend={() =>
            void run(
              () => api.call(IDENTITY_KYC_PROFILE_SUBMIT, { version: open.version }),
              uploadCaps,
              () => {
                setSent(true);
                onSent();
              },
            )
          }
        />
      </div>
    );
  };

  const problemNote = problem && (
    <div role="alert" data-testid="verification__guided-problem">
      {problem.kind === 'copy' ? <p>{problem.text}</p> : <Failure result={problem.result} />}
    </div>
  );
  const ready = resource.status === 'ready' ? resource.data : null;
  const draft = ready?.draft ?? null;
  const reached = draft ? (draft.recordId ? KYC_PROFILE_STEPS.length + 1 : draft.step) : 0;
  const ahead = forLevel !== undefined && !draft;
  return (
    <Panel
      surface="ledger"
      title={t('title')}
      headingId="verification-guided-title"
      count={
        ahead
          ? page.t('guidedFor', { level: forLevel })
          : draft && !draft.recordId
            ? page.t('stepsDone', { done: String(reached - 1), all: String(KYC_PROFILE_STEPS.length) })
            : undefined
      }
    >
      {resource.status === 'loading' ? (
        <Skel rows={3} />
      ) : (
        <ol className="app-rows" data-testid="verification__guided">
          {KYC_PROFILE_STEPS.map((step, i) => (
            <li key={step}>
              <Row
                lead={<Mark done={i + 1 < reached} n={i + 1 < reached ? undefined : i + 1} />}
                name={t(step)}
                sub={
                  ahead
                    ? undefined
                    : i + 1 < reached
                      ? page.t(draft?.recordId && step === 'review' ? 'stepSent' : 'stepSaved')
                      : i + 1 === reached
                        ? page.t('stepNext')
                        : page.t('stepNotStarted')
                }
                trailing={i + 1 < reached ? <StatusWord tone="done">{page.t('stepDone')}</StatusWord> : undefined}
              />
            </li>
          ))}
          {selfie}
        </ol>
      )}
      {!sheet && (
        <PFoot>
          <Key variant="quiet" disabled={disabled} onPress={() => onSheet(true)}>
            {draft && !draft.recordId ? page.t('continue') : <Copy k="start" />}
          </Key>
          <span className="app-label app-t2">
            <Copy k="intro" />
          </span>
        </PFoot>
      )}
      {!sheet && problemNote && <PLine>{problemNote}</PLine>}
      {sheet && (
        <Sheet title={t('title')} onClose={() => onSheet(false)} test={false}>
          {body()}
          {problemNote}
        </Sheet>
      )}
    </Panel>
  );
}

function GuidedStep({
  step,
  draft,
  caps,
  busy,
  onProblem,
  onSave,
  onUpload,
  onSend,
}: {
  step: KycProfileStep;
  draft: KycProfileDraft;
  caps: KycProfileUploadCaps | null;
  busy: boolean;
  onProblem: (problem: Problem | null) => void;
  onSave: (step: KycProfileFieldStep, fields: Record<string, JsonValue>) => void;
  onUpload: (file: File) => void;
  onSend: () => void;
}) {
  const { api } = useSession();
  const { t, Copy } = copy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  const f = draft.fields;
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === 'string' ? v : ''])),
  );
  const [file, setFile] = useState<File | null>(null);
  const country = (f.residence ?? '').toUpperCase();
  const types = useResource(
    (signal) =>
      (step === 'document' || step === 'review') && country
        ? api.call(IDENTITY_KYC_DOCUMENT_TYPES_READ, { country }, { signal })
        : Promise.resolve({ ok: true as const, data: { country: country || 'XX', published: false, types: [] } }),
    `verification-guided-types:${step}:${country}`,
  ).resource;
  const field = (key: keyof KycProfileFields, label: string, extra: Partial<Parameters<typeof TextField>[0]> = {}) => (
    <TextField
      label={label}
      formName={`kyc-${key}`}
      value={values[key] ?? ''}
      disabled={busy}
      onChange={(event) => setValues((v) => ({ ...v, [key]: event.target.value }))}
      {...extra}
    />
  );
  const trimmed = (key: string) => (values[key] ?? '').trim();
  const optional = (key: string) => trimmed(key) || null;
  const submit = (event: FormEvent, fields: Record<string, JsonValue>) => {
    event.preventDefault();
    onSave(step as KycProfileFieldStep, fields);
  };
  const saveButton = (
    <Key variant="lime" type="submit" disabled={busy}>
      <Copy k={busy ? 'saving' : 'save'} />
    </Key>
  );

  if (step === 'residence')
    return (
      <form
        className="lt-stack"
        onSubmit={(e) => submit(e, { residence: trimmed('residence').toUpperCase(), nationality: trimmed('nationality').toUpperCase() })}
      >
        {field('residence', t('residenceField'), { required: true, maxLength: 2, pattern: '[a-zA-Z]{2}', hint: t('countryHint') })}
        {field('nationality', t('nationalityField'), { required: true, maxLength: 2, pattern: '[a-zA-Z]{2}', hint: t('countryHint') })}
        {saveButton}
      </form>
    );
  if (step === 'identity')
    return (
      <form
        className="lt-stack"
        onSubmit={(e) =>
          submit(e, { legalName: trimmed('legalName'), localName: optional('localName'), dateOfBirth: trimmed('dateOfBirth') })
        }
      >
        {field('legalName', t('legalNameField'), { required: true, maxLength: 200, hint: t('legalNameHint') })}
        {field('localName', t('localNameField'), { maxLength: 200 })}
        {field('dateOfBirth', t('dateOfBirthField'), { required: true, type: 'date' })}
        {saveButton}
      </form>
    );
  if (step === 'document') {
    if (types.status === 'loading') return <Loading label={<Copy k="typesLoading" />} />;
    if (types.status === 'failed') return <Failure result={types.failure} />;
    if (!types.data.published)
      return (
        <p data-testid="verification__guided-doc-types" data-published="false">
          <Copy k="typesUnpublished" params={{ country: country || '—' }} />
        </p>
      );
    const chosen = types.data.types.find((row) => row.type === values.documentType) ?? null;
    return (
      <form
        className="lt-stack"
        data-testid="verification__guided-doc-types"
        data-published="true"
        onSubmit={(e) => submit(e, { documentType: trimmed('documentType'), documentNumber: trimmed('documentNumber') })}
      >
        <ChooseField
          label={<Copy k="documentTypeField" />}
          chevron={desktop}
          required
          value={values.documentType ?? ''}
          disabled={busy}
          onChange={(documentType) => setValues((v) => ({ ...v, documentType }))}
          options={[{ value: '', label: '', disabled: true }, ...types.data.types.map((row) => ({ value: row.type, label: row.label }))]}
        />
        {chosen?.originalRequired && (
          <p className="lt-muted">
            <Copy k="originalRequired" />
          </p>
        )}
        {field('documentNumber', t('documentNumberField'), { required: true, maxLength: 64 })}
        {saveButton}
      </form>
    );
  }
  if (step === 'address')
    return (
      <form
        className="lt-stack"
        onSubmit={(e) => submit(e, { addressLine: trimmed('addressLine'), city: trimmed('city'), postalCode: trimmed('postalCode') })}
      >
        {field('addressLine', t('addressLineField'), { required: true, maxLength: 200 })}
        {field('city', t('cityField'), { required: true, maxLength: 100 })}
        {field('postalCode', t('postalCodeField'), { required: true, maxLength: 20 })}
        {saveButton}
      </form>
    );
  if (step === 'upload') {
    if (!caps)
      return (
        <p data-testid="verification__guided-caps" data-caps="unset">
          <Copy k="capsUnset" />
        </p>
      );
    return (
      <form
        className="lt-stack"
        onSubmit={(event) => {
          event.preventDefault();
          if (!file) return;
          const tooLarge =
            kib(file.size) === kib(caps.maxBytes)
              ? t('tooLargeBytes', { size: String(file.size), max: String(caps.maxBytes) })
              : t('tooLarge', { size: String(kib(file.size)), kib: String(kib(caps.maxBytes)) });
          if (file.size === 0) return onProblem({ kind: 'copy', text: t('emptyFile') });
          if (file.size > caps.maxBytes) return onProblem({ kind: 'copy', text: tooLarge });
          if (!caps.contentTypes.includes(file.type.toLowerCase()))
            return onProblem({ kind: 'copy', text: t('wrongType', { types: caps.contentTypes.join(', ') }) });
          onUpload(file);
        }}
      >
        {f.documentId && (
          <p className="lt-muted">
            <Copy k="fileStored" />
          </p>
        )}
        <FileField
          label={t('fileField')}
          name="kyc-document-file"
          accept={caps.contentTypes.join(',')}
          required
          disabled={busy}
          hint={t('fileHint', { types: caps.contentTypes.join(', '), kib: String(kib(caps.maxBytes)) })}
          data-testid="verification__guided-caps"
          data-max-bytes={caps.maxBytes}
          onChange={(event) => {
            onProblem(null);
            setFile(event.target.files?.[0] ?? null);
          }}
        />
        <Key variant="lime" type="submit" disabled={busy || !file}>
          <Copy k="uploadButton" />
        </Key>
      </form>
    );
  }
  const rows: Array<[string, string | null]> = [
    [t('residenceField'), f.residence],
    [t('nationalityField'), f.nationality],
    [t('legalNameField'), f.legalName],
    [t('localNameField'), f.localName],
    [t('dateOfBirthField'), f.dateOfBirth],
    [
      t('documentTypeField'),
      (types.status === 'ready' && types.data.types.find((row) => row.type === f.documentType)?.label) || f.documentType,
    ],
    [t('documentNumberField'), f.documentNumber],
    [t('addressLineField'), f.addressLine],
    [t('cityField'), f.city],
    [t('postalCodeField'), f.postalCode],
  ];
  return (
    <div className="lt-stack" data-testid="verification__guided-review">
      <dl>
        {rows.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value ?? <Copy k="notEntered" />}</dd>
          </div>
        ))}
      </dl>
      <p className="app-label app-t2">{f.documentId ? <Copy k="fileStored" /> : <Copy k="notEntered" />}</p>
      <Key variant="lime" disabled={busy} onClick={onSend}>
        <Copy k="send" />
      </Key>
    </div>
  );
}
