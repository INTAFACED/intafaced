import { useRef, useState, type FormEvent } from 'react';
import { Button, ButtonLink, Field } from '@intafaced/ui/lit';
import { Dialog, QrCode } from '@intafaced/ui/lit/templates';
import { IDENTITY_TRUSTED_DEVICES_APPROVE, IDENTITY_TRUSTED_DEVICES_LIST } from '@intafaced/contracts/identity-trusted-devices-procedures';
import { useSession } from '../session';
import type { ApiResult } from '../../shared/api';
import { useBackoffPoll } from '../../shared/backoff-poll';
import { useMounted } from '../../shared/outside';
import { usePreferences } from '../../shared/preferences';
import { stamp } from '../../shared/time';
import { Failure, Loading } from './kit-parts';
import { confirmWithStepUp, type StepUpMethod } from './security-step-up';
import { approveStepUp, type TrustedDevices } from './trusted-devices-api';
import { connectDeviceCopy as copy } from './connect-device-copy';
import { deviceName } from './devices-api';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type Listed = { status: 'loading' } | { status: 'ready'; data: TrustedDevices } | { status: 'failed'; failure: Refusal };

/** How often the waiting list is read again while the dialog is open: a phone's sign-in shows within this. */
const CONNECT_DEVICE_POLL_MS = 4000;

const WORDED = ['auth.device_not_trusted', 'identity.device_not_found', 'auth.code_expired', 'auth.too_many_attempts'] as const;
type Worded = (typeof WORDED)[number];
const worded = (code: string | undefined): Worded | undefined =>
  (WORDED as readonly string[]).includes(code ?? '') ? (code as Worded) : undefined;
const named = (label: string) => deviceName({ userAgent: label, device: label }) ?? label;

/**
 * "Connect mobile device", the desk menu's second row (J-identity-02 #5, from the trusted side). Nothing here makes a
 * new way in: the phone signs in as any new browser does, waits on "Authorise this device", and this dialog approves
 * that waiting sign-in from this trusted session, with the same step-up (authenticator code or passkey) and the same
 * `trustedDevices.approve` call as Security's Trusted devices card. The code only opens sign-in on the phone; it
 * carries no secret. The waiting list is read again every few seconds while the dialog is open; a phone trusted while
 * it is open is listed as connected.
 */
export function ConnectDevice({ onClose, returnTo }: { onClose: () => void; returnTo?: () => HTMLElement | null }) {
  const { t } = copy.useCopy();
  const { api, userId } = useSession();
  const { timeZone } = usePreferences();
  const [listed, setListed] = useState<Listed>({ status: 'loading' });
  const known = useRef<ReadonlySet<string> | null>(null);
  const [pending, setPending] = useState<{ flowId: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Refusal | null>(null);
  const [problem, setProblem] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const mounted = useMounted();
  const signIn = `${location.origin}/login`;

  const read = async (signal?: AbortSignal) => {
    const answer = await api.call(IDENTITY_TRUSTED_DEVICES_LIST, undefined, signal ? { signal } : undefined);
    if (signal?.aborted || !mounted.current) return;
    if (!answer.ok) return setListed({ status: 'failed', failure: answer });
    // The devices trusted when the dialog first read the list: any other one was connected while it was open.
    known.current ??= new Set(answer.data.devices.map((device) => device.id));
    setListed({ status: 'ready', data: answer.data });
  };
  useBackoffPoll(userId ? `connect-device:${userId}` : null, read, () => CONNECT_DEVICE_POLL_MS);

  async function approve(method: 'code' | 'passkey', element: HTMLFormElement) {
    if (!pending || busy) return;
    const otp = String(new FormData(element).get('otp') ?? '').trim();
    if (method === 'code' && !/^\d{6}$/.test(otp)) return setProblem(true);
    setBusy(true);
    setFailure(null);
    setProblem(false);
    try {
      const how: StepUpMethod = method === 'code' ? { totpCode: otp } : { passkey: true };
      const approval = await confirmWithStepUp(api, approveStepUp(pending.flowId), how);
      const answer = approval.ok
        ? await api.call(IDENTITY_TRUSTED_DEVICES_APPROVE, { flowId: pending.flowId, stepUpApprovalId: approval.data.stepUpApprovalId })
        : approval;
      if (!mounted.current) return;
      if (!answer.ok) return setFailure(answer);
      setNote(t('approved'));
      setPending(null);
      await read();
    } finally {
      const field = element.elements.namedItem('otp');
      if (field instanceof HTMLInputElement) field.value = '';
      if (mounted.current) setBusy(false);
    }
  }

  const state = listed.status === 'ready' ? listed.data : null;
  const connected = state ? state.devices.filter((device) => known.current && !known.current.has(device.id)) : [];
  const refusal = failure ? worded(failure.code) : undefined;
  return (
    <Dialog title={t('title')} closeLabel={t('close')} onClose={onClose} pressOutside returnTo={returnTo} data-testid="connect-device">
      <p className="lo-disclosure lo-connect-lead">{t('lead')}</p>
      <div className="lo-connect-body">
        <QrCode
          value={signIn}
          label={t('qrLabel')}
          failed={t('qrFailed')}
          size="sm"
          showValue
          marks={{ 'data-testid': 'connect-device-qr' }}
        />
        <ol className="lo-connect-steps">
          <li>{t('step1')}</li>
          <li>{t('step2')}</li>
          <li>{t('step3')}</li>
        </ol>
      </div>
      {!userId ? (
        <div className="lo-connect-part" data-testid="connect-device-signed-out">
          <p className="lo-disclosure">{t('signedOut')}</p>
          <ButtonLink tone="secondary" size="sm" href={`/login?redirect=${encodeURIComponent(location.pathname + location.search)}`}>
            {t('signIn')}
          </ButtonLink>
        </div>
      ) : listed.status === 'loading' ? (
        <Loading />
      ) : listed.status === 'failed' ? (
        <Failure result={listed.failure} retry={() => void read()} />
      ) : (
        <section className="lo-connect-part" aria-label={t('waitingTitle')} data-testid="connect-device-waiting">
          <h3 className="lo-section-title">{t('waitingTitle')}</h3>
          {state?.check === 'off' ? (
            <p className="lo-disclosure" role="status" data-testid="connect-device-check-off">
              {t('checkOff')}
            </p>
          ) : null}
          {note ? <p role="status">{note}</p> : null}
          {failure ? refusal ? <p role="alert">{t(refusal)}</p> : <Failure result={failure} /> : null}
          {state && state.waiting.length > 0 ? (
            <ul className="lo-connect-rows">
              {state.waiting.map((row) => (
                <li key={row.flowId} className="lo-row" data-testid="connect-device-row">
                  <span className="lo-row-label">
                    {t('waitingRow', { device: named(row.label), time: stamp(row.createdAt, timeZone) })}
                  </span>
                  <Button
                    tone="secondary"
                    size="sm"
                    disabled={busy}
                    aria-label={t('approveLabel', { device: named(row.label) })}
                    onClick={() => {
                      setPending({ flowId: row.flowId, label: named(row.label) });
                      setFailure(null);
                      setProblem(false);
                      setNote(null);
                    }}
                  >
                    {t('approve')}
                  </Button>
                </li>
              ))}
            </ul>
          ) : state?.check === 'off' ? null : (
            <p className="lo-disclosure" data-testid="connect-device-empty">
              {t('waitingEmpty')}
            </p>
          )}
          {pending ? (
            <form
              ref={form}
              noValidate
              aria-label={t('approveTitle')}
              data-testid="connect-device-approve"
              onSubmit={(event: FormEvent<HTMLFormElement>) => {
                event.preventDefault();
                void approve('code', event.currentTarget);
              }}
            >
              <h3 className="lo-section-title">{t('approveTitle')}</h3>
              <p>
                <strong>{pending.label}</strong>
              </p>
              <p className="lo-disclosure">{t('approveBody')}</p>
              <Field
                label={t('otpField')}
                name="otp"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                disabled={busy}
                data-security-sensitive="true"
              />
              {problem ? <p role="alert">{t('invalidOtp')}</p> : null}
              <div className="lo-connect-actions">
                <Button tone="primary" size="sm" type="submit" disabled={busy}>
                  {busy ? t('working') : t('withCode')}
                </Button>
                <Button tone="secondary" size="sm" disabled={busy} onClick={() => form.current && void approve('passkey', form.current)}>
                  {t('withPasskey')}
                </Button>
                <Button tone="quiet" size="sm" disabled={busy} onClick={() => setPending(null)}>
                  {t('cancel')}
                </Button>
              </div>
            </form>
          ) : null}
          {connected.length > 0 ? (
            <>
              <h3 className="lo-section-title">{t('connectedTitle')}</h3>
              <ul className="lo-connect-rows" data-testid="connect-device-connected">
                {connected.map((device) => (
                  <li key={device.id} className="lo-row">
                    <span className="lo-row-label">
                      {t('connectedRow', { device: named(device.label), time: stamp(device.firstSeenAt, timeZone) })}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </section>
      )}
    </Dialog>
  );
}
