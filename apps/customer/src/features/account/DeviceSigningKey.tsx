import { useRef, useState, type FormEvent } from 'react';
import { Button, Field } from '@intafaced/ui/lit';
import {
  DEVICE_KEY_STEP_UP_PURPOSE,
  DEVICE_KEY_STEP_UP_SCOPE,
  deviceKeyProofMessage,
  hybridKeyFingerprint,
} from '@intafaced/contracts/device-signature';
import { IDENTITY_DEVICE_KEY_ADD, IDENTITY_DEVICE_KEY_VIEW } from '@intafaced/contracts/identity-device-key-procedures';
import { useSession } from '../session';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { useMounted } from '../../shared/outside';
import { stamp } from '../../shared/time';
import { usePreferences } from '../../shared/preferences';
import { makeHybridKey, signHybrid } from '../../shared/hybrid-key';
import { deviceKeyById, nameDeviceKey, saveDeviceKey } from '../../shared/device-signing-key';
import { Failure, Loading } from './kit-parts';
import { confirmWithStepUp, type StepUpMethod } from './security-step-up';
import { shortFingerprint } from './recovery-keys';
import { deviceSigningKeyCopy as copy } from './device-signing-key-copy';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
const WORDED = ['identity.device_key_exists', 'identity.device_key_invalid', 'identity.device_not_trusted'] as const;
type Worded = (typeof WORDED)[number];
const worded = (code: string | undefined): Worded | undefined =>
  (WORDED as readonly string[]).includes(code ?? '') ? (code as Worded) : undefined;

/**
 * This device's hybrid signing key in Security. Says whether this session is on a trusted device, whether that
 * device holds a key and whether this browser is the one holding it, and makes one: the key is made here, kept in this
 * browser, proved with both halves, and added after a step-up. Once added, the step-ups of the sensitive actions are
 * signed by it (`shared/step-up-device.ts`).
 */
export function DeviceSigningKey() {
  const { t, languageFor } = copy.useCopy();
  const { api, userId } = useSession();
  const { timeZone } = usePreferences();
  const [making, setMaking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Refusal | null>(null);
  const [problem, setProblem] = useState<'invalidOtp' | 'noStore' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const mounted = useMounted();
  const { resource, reload } = useResource(async (signal) => {
    if (!userId) return { ok: true as const, data: null };
    const view = await api.call(IDENTITY_DEVICE_KEY_VIEW, undefined, { signal });
    if (!view.ok) return view;
    const { key } = view.data;
    if (key) await nameDeviceKey(key.fingerprint, key.id);
    const here = key ? (await deviceKeyById(key.id)) !== null : false;
    return { ok: true as const, data: { ...view.data, here } };
  }, `device-signing-key:${userId}`);

  async function make(method: 'code' | 'passkey', element: HTMLFormElement) {
    if (busy) return;
    const otp = String(new FormData(element).get('otp') ?? '').trim();
    if (method === 'code' && !/^\d{6}$/.test(otp)) return setProblem('invalidOtp');
    setBusy(true);
    setFailure(null);
    setProblem(null);
    try {
      const made = await makeHybridKey();
      const fingerprint = await hybridKeyFingerprint(made.publicKey);
      const clientRequestId = `device-key:${fingerprint}`;
      const proof = await signHybrid(made.signer, deviceKeyProofMessage({ fingerprint, clientRequestId }));
      if (!(await saveDeviceKey({ fingerprint, keyId: null, publicKey: made.publicKey, signer: made.signer }))) {
        if (mounted.current) setProblem('noStore');
        return;
      }
      const how: StepUpMethod = method === 'code' ? { totpCode: otp } : { passkey: true };
      const approval = await confirmWithStepUp(
        api,
        {
          scope: DEVICE_KEY_STEP_UP_SCOPE,
          purpose: DEVICE_KEY_STEP_UP_PURPOSE,
          target: fingerprint,
          fields: { fingerprint, clientRequestId },
        },
        how,
      );
      const answer = approval.ok
        ? await api.call(IDENTITY_DEVICE_KEY_ADD, {
            publicKey: made.publicKey,
            proof,
            clientRequestId,
            stepUpApprovalId: approval.data.stepUpApprovalId,
          })
        : approval;
      if (answer.ok && answer.data.key) await nameDeviceKey(fingerprint, answer.data.key.id);
      if (!mounted.current) return;
      if (!answer.ok) {
        if (approval.ok) reload();
        return setFailure(answer);
      }
      setMaking(false);
      setNote(t('made'));
      reload();
    } finally {
      const field = element.elements.namedItem('otp');
      if (field instanceof HTMLInputElement) field.value = '';
      if (mounted.current) setBusy(false);
    }
  }

  if (resource.status === 'loading') return <Loading />;
  if (resource.status === 'failed') {
    return (
      <section data-testid="security__card" aria-label={t('title')} lang={languageFor('title')}>
        <h2>{t('title')}</h2>
        <Failure result={resource.failure} retry={reload} />
      </section>
    );
  }
  const state = resource.data;
  if (!state) return null;
  const refusal = failure ? worded(failure.code) : undefined;
  return (
    <section data-testid="security__card" data-card="device-signing-key" aria-label={t('title')} lang={languageFor('title')}>
      <h2>{t('title')}</h2>
      <p>{t('body')}</p>
      {note && <p role="status">{note}</p>}
      {failure && (refusal ? <p role="alert">{t(refusal)}</p> : <Failure result={failure} />)}
      {!state.trustedDevice ? (
        <p className="lt-hint" data-testid="device-key__state">
          {t('notTrusted')}
        </p>
      ) : state.key ? (
        <p className="lt-hint" data-testid="device-key__state">
          {state.here
            ? t('held', { time: stamp(state.key.createdAt, timeZone), fingerprint: shortFingerprint(state.key.fingerprint) })
            : t('heldElsewhere', { time: stamp(state.key.createdAt, timeZone) })}
        </p>
      ) : (
        <>
          <p className="lt-hint" data-testid="device-key__state">
            {t('none')}
          </p>
          {!making && (
            <Button tone="secondary" disabled={busy} onClick={() => setMaking(true)}>
              {t('make')}
            </Button>
          )}
        </>
      )}
      {making && state.trustedDevice && !state.key && (
        <form
          ref={form}
          noValidate
          aria-label={t('makeTitle')}
          onSubmit={(event: FormEvent<HTMLFormElement>) => {
            event.preventDefault();
            void make('code', event.currentTarget);
          }}
        >
          <h3>{t('makeTitle')}</h3>
          <p>{t('makeBody')}</p>
          <Field
            label={t('otpField')}
            name="otp"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            disabled={busy}
            data-security-sensitive="true"
          />
          {problem && <p role="alert">{t(problem)}</p>}
          <div className="lt-actions">
            <Button tone="primary" type="submit" disabled={busy}>
              {busy ? t('working') : t('withCode')}
            </Button>
            <Button tone="secondary" disabled={busy} onClick={() => form.current && void make('passkey', form.current)}>
              {t('withPasskey')}
            </Button>
            <Button tone="quiet" disabled={busy} onClick={() => setMaking(false)}>
              {t('cancel')}
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
