import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Key } from '@intafaced/ui/app';
import { defineCopy } from '../../shared/i18n';
import type { ApiResult } from '../../shared/api';
import { FailureNote } from '../../shared/failure-note';
import { useMounted } from '../../shared/outside';
import { useApi } from './session';
import { requestOwnerPasskey, type PasskeyAssertion } from './webauthn';

const copy = defineCopy('session.owner-passkey', {
  use: 'Use a passkey instead',
  waiting: 'Waiting for your passkey…',
  'portal.passkey_stopped': 'The passkey was cancelled or timed out. Nothing was changed.',
  'portal.passkey_unavailable': 'This browser cannot use passkeys here. Nothing was changed.',
  'portal.passkey_failed': 'The passkey did not answer. Nothing was changed.',
});

export function OwnerPasskey({
  look = 'lit',
  disabled,
  identifier,
  onAnswer,
}: {
  look?: 'lit' | 'app';
  disabled: boolean;
  identifier?: () => string | null;
  onAnswer: (passkey: PasskeyAssertion) => void;
}) {
  const { t, languageFor } = copy.useCopy();
  const api = useApi();
  const mounted = useMounted();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);

  async function ask() {
    const name = identifier?.();
    if (busy || name === null) return;
    setBusy(true);
    setFailure(null);
    const answer = await requestOwnerPasskey(api, name);
    if (!mounted.current) return;
    setBusy(false);
    if (answer.ok) onAnswer(answer.data);
    else setFailure(answer);
  }

  const code = failure?.code === 'portal.passkey_unreadable' ? 'portal.passkey_failed' : failure?.code;
  const worded =
    code === 'portal.passkey_stopped' || code === 'portal.passkey_unavailable' || code === 'portal.passkey_failed' ? code : null;
  return (
    <>
      {look === 'app' ? (
        <Key variant="grey" disabled={disabled || busy} onClick={() => void ask()} lang={languageFor('use')}>
          {t(busy ? 'waiting' : 'use')}
        </Key>
      ) : (
        <Button tone="secondary" type="button" disabled={disabled || busy} onClick={() => void ask()} lang={languageFor('use')}>
          {t(busy ? 'waiting' : 'use')}
        </Button>
      )}
      {failure &&
        (worded ? (
          <p role="alert" lang={languageFor(worded)}>
            {t(worded)}
          </p>
        ) : (
          <FailureNote result={failure} />
        ))}
    </>
  );
}
