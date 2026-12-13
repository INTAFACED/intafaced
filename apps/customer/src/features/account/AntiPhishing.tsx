import { useRef, useState, type FormEvent } from 'react';
import { Tag } from '@intafaced/ui/app';
import { useSession } from '../session';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { Button, Failure, Field, Loading } from './security-parts';
import { stamp } from '../../shared/time';
import { usePreferences } from '../../shared/preferences';
import { antiPhishingCopy as copy } from './anti-phishing-copy';
import { antiPhishingRefusal, antiPhishingStepUp, cleanAntiPhishingCode, type AntiPhishingRefusal } from './anti-phishing';
import { confirmWithStepUp, type StepUpMethod } from './security-step-up';
import { IDENTITY_PROFILE_ANTI_PHISHING_GET, IDENTITY_PROFILE_ANTI_PHISHING_SET } from '@intafaced/contracts/identity-profile-procedures';
import { useMounted } from '../../shared/outside';

type Mode = 'view' | 'set' | 'remove';

export function AntiPhishing({ start = 'view' }: { start?: 'view' | 'set' | 'remove' } = {}) {
  const { t, languageFor } = copy.useCopy();
  const { api, userId } = useSession();
  const { timeZone } = usePreferences();
  const [mode, setMode] = useState<Mode>(start);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const [problem, setProblem] = useState<'invalidCode' | 'invalidOtp' | AntiPhishingRefusal | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const mounted = useMounted();
  const form = useRef<HTMLFormElement | null>(null);
  const { resource, reload } = useResource(
    (signal) =>
      userId ? api.call(IDENTITY_PROFILE_ANTI_PHISHING_GET, undefined, { signal }) : Promise.resolve({ ok: true as const, data: null }),
    `anti-phishing:${userId}`,
  );

  async function save(method: 'code' | 'passkey', element: HTMLFormElement) {
    const data = new FormData(element);
    const code = mode === 'remove' ? '' : cleanAntiPhishingCode(String(data.get('anti-phishing-code') ?? ''));
    const otp = String(data.get('otp') ?? '').trim();
    if (code === null) return setProblem('invalidCode');
    if (method === 'code' && !/^\d{6}$/.test(otp)) return setProblem('invalidOtp');
    if (busy) return;
    setBusy(true);
    setFailure(null);
    setProblem(null);
    setNote(null);
    try {
      const requestId = crypto.randomUUID();
      const how: StepUpMethod = method === 'code' ? { totpCode: otp } : { passkey: true };
      const approval = await confirmWithStepUp(api, antiPhishingStepUp(code, requestId), how);
      const answer = approval.ok
        ? await api.call(IDENTITY_PROFILE_ANTI_PHISHING_SET, {
            code,
            clientRequestId: requestId,
            stepUpApprovalId: approval.data.stepUpApprovalId,
          })
        : approval;
      if (!mounted.current) return;
      if (!answer.ok) {
        const refusal = antiPhishingRefusal(answer);
        return refusal ? setProblem(refusal) : setFailure(answer);
      }
      setMode('view');
      setNote(t(code === '' ? (answer.data.changed ? 'removed' : 'nothingToRemove') : answer.data.changed ? 'saved' : 'unchanged'));
      reload();
    } finally {
      for (const name of ['otp', 'anti-phishing-code']) {
        const field = element.elements.namedItem(name);
        if (field instanceof HTMLInputElement) field.value = '';
      }
      if (mounted.current) setBusy(false);
    }
  }

  function open(next: Mode) {
    setNote(null);
    setFailure(null);
    setProblem(null);
    setMode(next);
  }

  if (resource.status === 'loading') return <Loading />;
  const unreadable = resource.status === 'failed' && antiPhishingRefusal(resource.failure) === 'refusedUnreadable';
  if (resource.status === 'failed' && !unreadable) {
    const refusal = antiPhishingRefusal(resource.failure);
    return (
      <section
        data-testid="security__anti-phishing"

        aria-label={t('title')}
        lang={languageFor('title')}
      >
        <p>{t('body')}</p>
        {refusal ? <p role="status">{t(refusal)}</p> : <Failure result={resource.failure} retry={reload} />}
      </section>
    );
  }
  const view = resource.status === 'ready' ? resource.data : { code: null, updatedAt: null };
  if (!view) return null;
  const problemText = problem ? t(problem) : null;
  return (
    <section
      data-testid="security__anti-phishing"

      aria-label={t('title')}
      lang={languageFor('title')}
    >
      <p>{t('body')}</p>
      <p className="app-label app-t2">{t('carried')}</p>
      {unreadable ? (
        <p>{t('refusedUnreadable')}</p>
      ) : view.code ? (
        <p>
          <strong>{t('current', { code: view.code })}</strong>
          {view.updatedAt && <span className="app-label app-t2"> · {t('setAt', { time: stamp(view.updatedAt, timeZone) })}</span>}
        </p>
      ) : (
        <p className="app-label app-t2">{t('none')}</p>
      )}
      <figure data-testid="security__mail-preview" aria-label={t('previewTitle')}>
        <figcaption>
          {t('previewTitle')}{' '}
          <span data-testid="security__ref">
            <Tag>{t('previewSample')}</Tag>
          </span>
        </figcaption>
        <p>{view.code ? t('previewLine', { code: view.code }) : t('previewNone')}</p>
      </figure>
      {note && <p role="status">{note}</p>}
      {failure && <Failure result={failure} />}
      {mode === 'view' ? (
        <div className="app-safe__acts">
          <Button tone="secondary" onClick={() => open('set')}>
            {view.code ? t('change') : t('setCode')}
          </Button>
          {(view.code || unreadable) && (
            <Button tone="quiet" onClick={() => open('remove')}>
              {t('remove')}
            </Button>
          )}
        </div>
      ) : (
        <form
          ref={form}

          noValidate
          aria-label={mode === 'remove' ? t('removeTitle') : t('title')}
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            void save('code', event.currentTarget);
          }}
        >
          {mode === 'remove' ? (
            <p>{t('removeBody')}</p>
          ) : (
            <Field
              label={t('codeField')}
              name="anti-phishing-code"
              hint={t('codeHint')}
              autoComplete="off"
              spellCheck={false}
              maxLength={20}
              required
              disabled={busy}
              data-security-sensitive="true"
            />
          )}
          <Field
            label={t('otpField')}
            name="otp"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            disabled={busy}
            data-security-sensitive="true"
          />
          {problemText && <p role="alert">{problemText}</p>}
          <div className="app-safe__acts">
            <Button tone="primary" type="submit" disabled={busy}>
              {busy ? t('working') : mode === 'remove' ? t('removeCode') : t('save')}
            </Button>
            <Button tone="secondary" disabled={busy} onClick={() => form.current && void save('passkey', form.current)}>
              {mode === 'remove' ? t('removePasskey') : t('savePasskey')}
            </Button>
            <Button tone="quiet" disabled={busy} onClick={() => open('view')}>
              {t('cancel')}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
