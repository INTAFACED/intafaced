import { useRef, useState, type FormEvent } from 'react';
import { useInterval } from '../../shared/outside';
import { useFocusStep } from '../../shared/focus-step';
import { CardNote, Door, Icon, Key, Row, Rows, StatusWord, TextField } from '@intafaced/ui/app';
import type { ApiResult, DeviceAuthorisation } from '../../shared/api';
import { useSession, type Session } from '../session';
import { validAuthSession } from './public-auth-guards';
import { RefusalWords, WayInFailure, WayInFoot, WayInLede, WayInRefusal } from './way-in/WayInFrame';
import { deviceApprovalCopy } from './device-approval-copy';
import { IDENTITY_AUTH_DEVICE_COMPLETE, IDENTITY_AUTH_DEVICE_APPROVE } from '@intafaced/contracts/identity-auth-procedures';
import { usePreferences } from '../../shared/preferences';
import { clockTime } from '../../shared/time';
import { RefusalReference } from '../../shared/refusal-reference';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

const WORDED = [
  'auth.code_invalid',
  'auth.code_expired',
  'auth.too_many_attempts',
  'auth.device_authorisation_invalid',
  'auth.device_authorisation_used',
  'auth.device_authorisation_pending',
] as const;
type Worded = (typeof WORDED)[number];
const worded = (code: string | undefined): code is Worded => (WORDED as readonly string[]).includes(code ?? '');
const FINAL = new Set([
  'auth.code_expired',
  'auth.too_many_attempts',
  'auth.device_authorisation_invalid',
  'auth.device_authorisation_used',
]);
const POLL_MS = 4000;

export function DeviceApproval({
  waiting,
  onSignedIn,
  onCancel,
  titled = false,
}: {
  waiting: DeviceAuthorisation;
  onSignedIn: (session: Session) => void;
  onCancel: () => void;
  titled?: boolean;
}) {
  const { t } = deviceApprovalCopy.useCopy();
  const { api, commit } = useSession();
  const { timeZone } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [final, setFinal] = useState(false);
  const inFlight = useRef<Promise<void> | null>(null);
  const done = useRef(false);
  const top = useRef<HTMLElement>(null);

  useFocusStep([], () => top.current);

  function finish(answer: ApiResult<Session>, quiet: boolean): void {
    if (done.current) return;
    if (answer.ok) {
      if (!validAuthSession(answer.data)) {
        setRefusal({ ok: false, reason: 'uncertain', message: t('auth.device_authorisation_invalid') });
        return;
      }
      done.current = true;
      commit(answer.data);
      onSignedIn(answer.data);
      return;
    }
    if (quiet && answer.code === 'auth.device_authorisation_pending') return;
    if (FINAL.has(answer.code ?? '')) setFinal(true);
    setRefusal(answer);
  }

  async function call(send: () => Promise<ApiResult<Session>>, quiet = false) {
    if (done.current) return;
    if (inFlight.current) {
      if (quiet) return;
      await inFlight.current;
      if (done.current) return;
    }
    if (!quiet) {
      setBusy(true);
      setRefusal(null);
    }
    const request = (async () => {
      finish(await send(), quiet);
    })();
    inFlight.current = request;
    try {
      await request;
    } finally {
      if (inFlight.current === request) inFlight.current = null;
      if (!quiet) setBusy(false);
    }
  }

  useInterval(
    () => void call(() => api.call(IDENTITY_AUTH_DEVICE_COMPLETE, { flowId: waiting.flowId, secret: waiting.secret }), true),
    final ? null : POLL_MS,
  );

  function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const input = event.currentTarget.elements.namedItem('deviceCode');
    const code = input instanceof HTMLInputElement ? input.value.replace(/\s/g, '') : '';
    if (!code) {
      setRefusal({ ok: false, reason: 'error', message: t('codeMissing'), code: 'codeMissing' });
      return;
    }
    if (input instanceof HTMLInputElement) input.value = '';
    void call(() => api.call(IDENTITY_AUTH_DEVICE_APPROVE, { flowId: waiting.flowId, secret: waiting.secret, code }));
  }

  const expires = clockTime(Date.parse(waiting.expiresAt), timeZone);
  const readNow = () => void call(() => api.call(IDENTITY_AUTH_DEVICE_COMPLETE, { flowId: waiting.flowId, secret: waiting.secret }));
  const byCode = waiting.mailed && !final;
  const card = (
    <section ref={top} tabIndex={-1} aria-label={t('title')} data-focus-sheet="v2-solid">
      <form method="post" className="app-wi__form" onSubmit={approve}>
        {!titled && <h2 className="app-head">{t('title')}</h2>}
        <WayInLede>{t('intro')}</WayInLede>
        {!final && (
          <div className="app-box">
            <Rows>
              <li>
                <Row
                  size="card"
                  lead={<Icon name="mobile" small />}
                  name={t('approveThere')}
                  sub={t('approveWhere')}
                  trailing={<StatusWord tone="live">{t('waiting')}</StatusWord>}
                />
              </li>
            </Rows>
          </div>
        )}
        {byCode ? (
          <TextField
            label={t('code')}
            formName="deviceCode"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={12}
            placeholder={t('digits')}
            required
            disabled={busy}
            hint={
              <span>
                <span role="status">{t('mailed')}</span> {t('expires', { time: expires })}
              </span>
            }
          />
        ) : (
          !final && <WayInLede role="status">{t('unmailed')}</WayInLede>
        )}
        {refusal &&
          (refusal.code === 'codeMissing' || worded(refusal.code) ? (
            <WayInRefusal>
              <RefusalWords text={refusal.code === 'codeMissing' ? t('codeMissing') : t(refusal.code as Worded)} />
              {refusal.code !== 'codeMissing' && <RefusalReference code={refusal.code} />}
            </WayInRefusal>
          ) : (
            <WayInFailure result={refusal} />
          ))}
        {!titled && !final && (
          <div className="app-wi__doors">
            {byCode && (
              <Door disabled={busy} onPress={readNow}>
                {t('continue')}
              </Door>
            )}
            <Door disabled={busy} onPress={onCancel}>
              {t('cancel')}
            </Door>
          </div>
        )}
        {!final && !byCode && <p className="app-wi__lede app-label">{t('expires', { time: expires })}</p>}
        {!final && <CardNote quiet icon="trade" name={t('positions')} sub={t('positionsSub')} />}
        <WayInFoot label={byCode ? t('orCode') : undefined}>
          {byCode ? (
            <Key variant="lime" type="submit" aria-disabled={busy || undefined}>
              {busy ? t('checking') : t('approve')}
            </Key>
          ) : (
            <Key variant="lime" aria-disabled={busy || undefined} onClick={() => !busy && (final ? onCancel() : readNow())}>
              {t(final ? 'cancel' : 'continue')}
            </Key>
          )}
        </WayInFoot>
      </form>
    </section>
  );
  return titled ? (
    card
  ) : (
    <div data-system="app" className="app-shell app-wi__solo">
      {card}
    </div>
  );
}
