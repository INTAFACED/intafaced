import { useRef, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { requestOwnerPasskey, useSession } from '../session';
import { publicAuthCopy } from './public-auth-copy';
import { IDENTITY_ACCOUNT_APPEAL_SUBMIT_SIGNED_OUT } from '@intafaced/contracts/identity-account-appeal-procedures';

export type ClosedSignIn = { identifier: string; password?: string };

export function ClosedAppeal({ take }: { take: () => ClosedSignIn | null }) {
  const { t, languageFor } = publicAuthCopy.useCopy();
  const { api } = useSession();
  const [answer, setAnswer] = useState<'sending' | 'not_allowed' | 'sent' | 'failed' | null>(null);
  const requestKey = useRef<string>(crypto.randomUUID());

  async function send() {
    if (answer === 'sending') return;
    const signIn = take();
    if (!signIn) return setAnswer('failed');
    setAnswer('sending');
    const { identifier, password } = signIn;
    const passkey = password === undefined ? await requestOwnerPasskey(api, identifier) : null;
    if (passkey && !passkey.ok) return setAnswer('failed');
    const proof = passkey ? { passkey: passkey.data } : { password: password! };
    const sent = await api.call(IDENTITY_ACCOUNT_APPEAL_SUBMIT_SIGNED_OUT, {
      identifier,
      ...proof,
      text: t('appealClosedText'),
      clientRequestId: requestKey.current,
    });
    setAnswer(sent.ok ? 'sent' : sent.code === 'identity.appeal_not_allowed' ? 'not_allowed' : 'failed');
  }

  const words =
    answer === 'not_allowed'
      ? 'appealClosedNotAllowed'
      : answer === 'sent'
        ? 'appealClosedSent'
        : answer === 'failed'
          ? 'appealClosedFailed'
          : null;
  return (
    <>
      {answer === null || answer === 'sending' ? (
        <Button tone="secondary" disabled={answer === 'sending'} onClick={() => void send()} lang={languageFor('stateAppealClosed')}>
          {answer === 'sending' ? t('appealClosedSending') : t('stateAppealClosed')}
        </Button>
      ) : null}
      {words && (
        <p data-testid="closed-appeal__answer" data-answer={answer} lang={languageFor(words)}>
          {t(words)}
        </p>
      )}
    </>
  );
}
