import { useRef, useState } from 'react';
import { Key } from '@intafaced/ui/app';
import { useSession } from '../session';
import type { ApiResult } from '../../shared/api';
import { FailureNote } from '../../shared/failure-note';
import { socialSignInCopy } from './social-sign-in-copy';
import { WayInRefusal } from './way-in/WayInFrame';
import { IDENTITY_AUTH_OAUTH_START } from '@intafaced/contracts/identity-auth-procedures';
import { leaveTo } from '../../app/location';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type Kind = 'social' | 'wallet';
const WORDED = ['idp.social', 'identity.social_provider_config_incomplete', 'identity.social_flow_ttl_unset'] as const;

export function SocialSignIn({ onWallet }: { onWallet?: () => Promise<boolean> } = {}) {
  const { t } = socialSignInCopy.useCopy();
  const { api } = useSession();
  const [busy, setBusy] = useState<Kind | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const running = useRef(false);

  async function start(kind: Kind) {
    if (running.current) return;
    running.current = true;
    setBusy(kind);
    setRefusal(null);
    if (kind === 'wallet' && onWallet && (await onWallet())) {
      running.current = false;
      setBusy(null);
      return;
    }
    const answer = await api.call(IDENTITY_AUTH_OAUTH_START, { provider: kind });
    const target = answer.ok ? new URL(answer.data.authorizationUrl) : null;
    if (target?.protocol === 'https:') {
      leaveTo(target.href);
      return;
    }
    running.current = false;
    setBusy(null);
    setRefusal(answer.ok ? { ok: false, reason: 'error', message: t('unsafe') } : answer);
  }

  const code = (WORDED as readonly string[]).includes(refusal?.code ?? '') ? (refusal!.code as (typeof WORDED)[number]) : undefined;
  return (
    <div className="auth-focus__stack">
      <p className="auth-focus__or">{t('or')}</p>
      <div className="auth-focus__row">
        {(['social', 'wallet'] as const).map((kind) => (
          <Key key={kind} variant="line" disabled={busy !== null} onClick={() => void start(kind)}>
            {busy === kind ? t('starting') : t(kind)}
          </Key>
        ))}
      </div>
      {code ? (
        <WayInRefusal>
          <p>{t(code)}</p>
          <small className="app-label" lang="zxx">
            {code}
          </small>
        </WayInRefusal>
      ) : (
        refusal && <FailureNote result={refusal} />
      )}
    </div>
  );
}
