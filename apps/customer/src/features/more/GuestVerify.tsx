import { useState } from 'react';
import { SUPPORT_GUEST_VERIFY } from '@intafaced/contracts/support-guest-verify-procedures';
import { SUPPORT_GUEST_REQUEST_PATH } from '@intafaced/contracts/support-guest';
import { Key, useAppProduct } from '@intafaced/ui/app';
import { Button } from '@intafaced/ui/lit';
import { FlowTemplate } from '@intafaced/ui/lit/templates';
import { useDataEnv } from '../../data/hooks';
import type { ApiResult } from '../../shared/api';
import { ServiceOffNotice } from '../../shared/service-off';
import { leaveTo } from '../../app/location';
import { guestCopy } from './support-guest-copy';
import { guestRefusalWords, keptToken, refusalCode } from './support-guest';
import { WayInNote } from '../public';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type GuestT = ReturnType<typeof guestCopy.useCopy>['t'];

function GuestVerifyRefusal({ refusal, t }: { refusal: Refusal; t: GuestT }) {
  const words = guestRefusalWords(refusal, 'openFailed');
  if (words.kind === 'not-connected')
    return (
      <div role="alert" data-testid="support-guest-not-connected">
        <ServiceOffNotice code="vendor.email" action={t('verifyAction')} />
        <p className="lt-muted">{t('pendingBody')}</p>
      </div>
    );
  const sentence = words.key === 'unset' ? t('unset', { setting: words.setting }) : t(words.key);
  return (
    <p role="alert" className="lt-refusal" data-testid="support-guest-refusal" data-code={words.code ?? undefined}>
      {sentence} {words.code ? <small lang="zxx">{words.code}</small> : null}
    </p>
  );
}

/** External: A guest link that opens nothing, on the desktop way in: why, and the way back to the request form. */
export function GuestLinkDead({ code, testId }: { code: string | null; testId: string }) {
  const { t } = guestCopy.useCopy();
  const expired = code === 'support.guest_link_expired';
  return (
    <div data-testid={testId}>
      <WayInNote
        title={expired ? t('expiredTitle') : t('invalidTitle')}
        room="guest-request"
        keys={
          <Key variant="lime" href="/support/new" data-testid="support-guest-back">
            {t('backToForm')}
          </Key>
        }
      >
        <div role="alert" data-testid="support-guest-link-dead" data-code={code ?? undefined}>
          <p>{expired ? t('expiredBody') : t('invalidBody')}</p>
          {code ? <small lang="zxx">{code}</small> : null}
        </div>
      </WayInNote>
    </div>
  );
}

export function GuestVerify() {
  const { t } = guestCopy.useCopy();
  const { api } = useDataEnv();
  const [token] = useState(() => keptToken('token', 'support-guest-verify'));
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);

  async function open() {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    const answer = await api.call(SUPPORT_GUEST_VERIFY, { token });
    setBusy(false);
    if (answer.ok) leaveTo(`${SUPPORT_GUEST_REQUEST_PATH}#access=${answer.data.access}`);
    else setRefusal(answer);
  }

  const code = refusal ? refusalCode(refusal) : null;
  const dead = !token || code === 'support.guest_link_invalid' || code === 'support.guest_link_expired';
  const title = code === 'support.guest_link_expired' ? t('expiredTitle') : dead ? t('invalidTitle') : t('verifyTitle');
  if (useAppProduct() === 'desktop')
    return dead ? (
      <GuestLinkDead code={code} testId="support-guest-verify" />
    ) : (
      <div data-testid="support-guest-verify">
        <WayInNote
          title={title}
          sub={t('verifyEyebrow')}
          room="guest-request"
          keys={
            <>
              <Key variant="lime" onPress={() => void open()} disabled={busy}>
                {busy ? t('verifying') : t('verifyButton')}
              </Key>
              <Key variant="line" href="/support/new" data-testid="support-guest-back">
                {t('backToForm')}
              </Key>
            </>
          }
        >
          <p>{t('verifyIntro')}</p>
          {refusal ? <GuestVerifyRefusal refusal={refusal} t={t} /> : null}
        </WayInNote>
      </div>
    );
  return (
    <div data-testid="support-guest-verify">
      <FlowTemplate
        title={title}
        description={t('verifyEyebrow')}
        state={{ kind: 'ready' }}
        step={
          <div className="lt-stack">
            {dead ? (
              <div className="lt-refusal" role="alert" data-testid="support-guest-link-dead" data-code={code ?? undefined}>
                <p className="lt-refusal-body">{code === 'support.guest_link_expired' ? t('expiredBody') : t('invalidBody')}</p>
                {code ? (
                  <small className="lt-ref" lang="zxx">
                    {code}
                  </small>
                ) : null}
              </div>
            ) : (
              <>
                <p className="lt-muted">{t('verifyIntro')}</p>
                <div className="lt-actions">
                  <Button tone="primary" onClick={() => void open()} disabled={busy}>
                    {busy ? t('verifying') : t('verifyButton')}
                  </Button>
                </div>
                {refusal ? <GuestVerifyRefusal refusal={refusal} t={t} /> : null}
              </>
            )}
          </div>
        }
        help={
          <p>
            <a className="lt-link" href="/support/new" data-testid="support-guest-back">
              {t('backToForm')}
            </a>
          </p>
        }
      />
    </div>
  );
}
