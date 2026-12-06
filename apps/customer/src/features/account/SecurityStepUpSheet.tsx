import { useState, type FormEvent } from 'react';
import { Button, Field } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import type { ApiResult } from '../../shared/api';
import { defineCopy } from '../../shared/i18n';
import { useRoomAbort } from '../../shared/room-abort';
import { useSession } from '../session';
import { confirmWithStepUp, type StepUpBegin, type StepUpMethod } from './security-step-up';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

const sheetCopy = defineCopy(
  'account.securityStepUp',
  {
    title: 'Confirm it’s you',
    passkey: 'Use a passkey',
    passkeyWaiting: 'Waiting for your passkey…',
    or: 'Or enter a code',
    code: 'Authenticator code or recovery code',
    codeHint: '6 digits from your authenticator app.',
    confirm: 'Confirm',
    checking: 'Checking…',
    cancel: 'Not now',
    codeShort: 'Enter the 6 digits from your authenticator app.',
    codeBad: 'That code didn’t match. Check your authenticator app and try again.',
    noAuthenticator: 'No authenticator app is saved on this account. Use a passkey, or add an authenticator app in Security settings.',
    noPasskey: 'No passkey is saved on this account. Enter a code, or add a passkey in Security settings.',
    passkeyBad: 'That passkey check didn’t work. Try again, or enter a code.',
    passkeyStopped: 'The passkey check was cancelled or timed out. Try again, or enter a code.',
    passkeyFailed: 'The browser could not read your passkey. Try again, or enter a code.',
    passkeyUnavailable: 'Passkeys need a secure browser connection here. Enter a code instead.',
    failed: 'We couldn’t confirm it’s you. Try again.',
  } as const,
  {
    es: {
      title: 'Confirma que eres tú',
      passkey: 'Usar una passkey',
      passkeyWaiting: 'Esperando tu passkey…',
      or: 'O introduce un código',
      code: 'Código del autenticador o código de recuperación',
      codeHint: '6 dígitos de tu app de autenticación.',
      confirm: 'Confirmar',
      checking: 'Comprobando…',
      cancel: 'Ahora no',
      codeShort: 'Introduce los 6 dígitos de tu app de autenticación.',
      codeBad: 'Ese código no coincide. Revisa tu app de autenticación e inténtalo de nuevo.',
      noAuthenticator: 'No hay una app de autenticación guardada en esta cuenta. Usa una passkey, o añade una en Ajustes de seguridad.',
      noPasskey: 'No hay una passkey guardada en esta cuenta. Introduce un código, o añade una passkey en Ajustes de seguridad.',
      passkeyBad: 'Esa comprobación de passkey no funcionó. Inténtalo de nuevo, o introduce un código.',
      passkeyStopped: 'La comprobación de passkey se canceló o caducó. Inténtalo de nuevo, o introduce un código.',
      passkeyFailed: 'El navegador no pudo leer tu passkey. Inténtalo de nuevo, o introduce un código.',
      passkeyUnavailable: 'Las passkeys necesitan una conexión segura del navegador aquí. Introduce un código.',
      failed: 'No pudimos confirmar que eres tú. Inténtalo de nuevo.',
    },
    fr: {
      title: 'Confirme que c’est toi',
      passkey: 'Utiliser une passkey',
      passkeyWaiting: 'En attente de ta passkey…',
      or: 'Ou saisis un code',
      code: 'Code d’authentification ou code de récupération',
      codeHint: '6 chiffres de ton app d’authentification.',
      confirm: 'Confirmer',
      checking: 'Vérification…',
      cancel: 'Pas maintenant',
      codeShort: 'Saisis les 6 chiffres de ton app d’authentification.',
      codeBad: 'Ce code ne correspond pas. Vérifie ton app d’authentification et réessaie.',
      noAuthenticator:
        'Aucune app d’authentification n’est enregistrée sur ce compte. Utilise une passkey, ou ajoutes-en une dans les réglages de sécurité.',
      noPasskey: 'Aucune passkey n’est enregistrée sur ce compte. Saisis un code, ou ajoute une passkey dans les réglages de sécurité.',
      passkeyBad: 'Cette vérification de passkey n’a pas fonctionné. Réessaie, ou saisis un code.',
      passkeyStopped: 'La vérification de passkey a été annulée ou a expiré. Réessaie, ou saisis un code.',
      passkeyFailed: 'Le navigateur n’a pas pu lire ta passkey. Réessaie, ou saisis un code.',
      passkeyUnavailable: 'Les passkeys exigent ici une connexion sécurisée du navigateur. Saisis un code.',
      failed: 'Nous n’avons pas pu confirmer que c’est toi. Réessaie.',
    },
  },
);

type CopyKey = Parameters<ReturnType<typeof sheetCopy.useCopy>['t']>[0];

const REFUSAL_KEYS: Readonly<Record<string, CopyKey>> = {
  'auth.mfa_invalid': 'codeBad',
  'auth.mfa_not_enrolled': 'noAuthenticator',
  'auth.webauthn_not_enrolled': 'noPasskey',
  'auth.webauthn_invalid': 'passkeyBad',
  'stepUp.no_passkey': 'noPasskey',
  'portal.passkey_stopped': 'passkeyStopped',
  'portal.passkey_unavailable': 'passkeyUnavailable',
  'portal.passkey_failed': 'passkeyFailed',
  'portal.passkey_unreadable': 'passkeyFailed',
};

export type FactorStepUpApproval = {
  readonly clientRequestId: string;
  readonly stepUpApprovalId: string;
};

/**
 * Action-bound "Confirm it’s you" sheet for Security's own factor changes (passkey add/remove, TOTP add).
 * Mints a single-use approval via `stepUp.begin`/`stepUp.complete` bound to the operation's own request id,
 * passes it to `run` in memory only, and drops it once done.
 */
export function SecurityStepUpSheet({
  why,
  requestId,
  buildRequest,
  run,
  onDone,
  onCancel,
}: {
  why: string;
  requestId: string;
  buildRequest: (id: string) => StepUpBegin;
  run: (approval: FactorStepUpApproval) => Promise<ApiResult<unknown>>;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { api } = useSession();
  const { t } = sheetCopy.useCopy();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'code' | 'passkey' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const alive = useRoomAbort();
  const gone = () => alive.current?.signal.aborted ?? true;

  const wordsFor = (result: Failed) =>
    result.code && REFUSAL_KEYS[result.code] ? t(REFUSAL_KEYS[result.code]!) : result.message || t('failed');

  async function confirm(method: StepUpMethod, how: 'code' | 'passkey') {
    if (busy) return;
    setBusy(how);
    setProblem(null);
    const approved = await confirmWithStepUp(api, buildRequest(requestId), method, alive.current?.signal);
    if (gone()) return;
    if (!approved.ok) {
      setBusy(null);
      setProblem(wordsFor(approved));
      return;
    }
    const answer = await run({ clientRequestId: requestId, stepUpApprovalId: approved.data.stepUpApprovalId });
    if (gone()) return;
    setBusy(null);
    if (!answer.ok) {
      setProblem(answer.message || t('failed'));
      return;
    }
    setCode('');
    onDone();
  }

  function withCode(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;
    if (!/^\d{6}$/.test(code)) {
      setProblem(t('codeShort'));
      return;
    }
    void confirm({ totpCode: code }, 'code');
  }

  return (
    <Sheet
      open
      title={t('title')}
      onClose={() => {
        if (!busy) onCancel();
      }}
    >
      <p className="lt-hint">{why}</p>
      <Button tone="secondary" disabled={busy !== null} onClick={() => void confirm({ passkey: true }, 'passkey')}>
        {busy === 'passkey' ? t('passkeyWaiting') : t('passkey')}
      </Button>
      <p className="lt-hint">{t('or')}</p>
      <form onSubmit={withCode} noValidate>
        <Field
          label={t('code')}
          hint={t('codeHint')}
          name="security-stepup-code"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          disabled={busy !== null}
          onChange={(event) => setCode(event.target.value.trim().slice(0, 6))}
        />
        <Button type="submit" tone="primary" disabled={busy !== null || code.length < 6}>
          {busy === 'code' ? t('checking') : t('confirm')}
        </Button>
      </form>
      {problem && (
        <p data-testid="failure" role="alert">
          {problem}
        </p>
      )}
      <Button tone="quiet" disabled={busy !== null} onClick={onCancel}>
        {t('cancel')}
      </Button>
    </Sheet>
  );
}
