import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { z } from 'zod';
import { useSession } from '../session';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { Button, EmptyState, Field } from '@intafaced/ui/lit';
import { Failure, Loading } from './kit-parts';
import { stamp } from '../../screens/money/time';
import { usePreferences } from '../../shared/preferences';
import { passkeyNamesCopy as copy } from './passkey-names-copy';
import {
  cleanName,
  encodePurposes,
  passkeyList,
  PASSKEY_PURPOSES,
  purposesStepUp,
  renamed,
  renameStepUp,
  secondStepStepUp,
  type PasskeyPurpose,
} from './passkey-names';
import { confirmWithStepUp, type StepUpBegin, type StepUpMethod } from './security-step-up';
import { callAs } from '../../shared/api';
import { IDENTITY_LIST_PASSKEYS } from '@intafaced/contracts/identity-list-passkeys-procedures';
import { IDENTITY_SET_PASSKEY_PURPOSES } from '@intafaced/contracts/identity-set-passkey-purposes-procedures';
import { IDENTITY_SET_PASSKEY_SECOND_STEP } from '@intafaced/contracts/identity-set-passkey-second-step-procedures';
import { IDENTITY_RENAME_PASSKEY } from '@intafaced/contracts/identity-rename-passkey-procedures';

type Editing = { kind: 'rename' | 'purposes'; credentialId: string } | { kind: 'secondStep' } | null;

/**
 * Passkey names and types in Security (slice I-signin-sessions-09): label, kind, added and last-used time, the owner's
 * per-account limit (or "no limit set"), and rename. Each passkey can be kept for some actions only, and sign-in can
 * ask for a passkey after the password (I-signin-sessions-10). Every change confirms with a fresh 6-digit code or a
 * passkey first, and every attempt asks for its own confirmation, so a refused change never reuses a spent one.
 * `revision` goes up when Security adds or removes a passkey, and these names load again.
 */
export function PasskeyNames({ revision = 0 }: { revision?: number } = {}) {
  const { t, languageFor } = copy.useCopy();
  const { api, userId } = useSession();
  const { timeZone } = usePreferences();
  const [editing, setEditing] = useState<Editing>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const [problem, setProblem] = useState<'invalidName' | 'invalidCode' | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const mounted = useRef(true);
  const form = useRef<HTMLFormElement | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const { resource, reload } = useResource(
    (signal) =>
      userId
        ? callAs(api, IDENTITY_LIST_PASSKEYS, { limit: 200 }, passkeyList, { signal })
        : Promise.resolve({ ok: true as const, data: null }),
    // A passkey added or removed in Security's own list reloads these names.
    `passkey-names:${userId}:${revision}`,
  );

  /** Confirm the change named by `request`, then send it with the approval. */
  async function confirmed(
    element: HTMLFormElement,
    method: 'code' | 'passkey',
    request: (requestId: string) => StepUpBegin | null,
    send: (requestId: string, stepUpApprovalId: string) => Promise<ApiResult<unknown>>,
    saved: string,
  ) {
    const data = new FormData(element);
    const code = String(data.get('code') ?? '').trim();
    const requestId = crypto.randomUUID();
    const begin = request(requestId);
    if (!begin) return setProblem('invalidName');
    if (method === 'code' && !/^\d{6}$/.test(code)) return setProblem('invalidCode');
    if (busy) return;
    setBusy(true);
    setFailure(null);
    setProblem(null);
    try {
      const how: StepUpMethod = method === 'code' ? { totpCode: code } : { passkey: true };
      const approval = await confirmWithStepUp(api, begin, how);
      const answer = approval.ok ? await send(requestId, approval.data.stepUpApprovalId) : approval;
      if (!mounted.current) return;
      if (!answer.ok) return setFailure(answer);
      setEditing(null);
      setNote(saved);
      reload();
    } finally {
      const field = element.elements.namedItem('code');
      if (field instanceof HTMLInputElement) field.value = '';
      if (mounted.current) setBusy(false);
    }
  }

  function rename(credentialId: string, method: 'code' | 'passkey', element: HTMLFormElement) {
    const label = cleanName(String(new FormData(element).get('name') ?? ''));
    if (!label) return setProblem('invalidName');
    return confirmed(
      element,
      method,
      (requestId) => renameStepUp(credentialId, label, requestId),
      (requestId, stepUpApprovalId) =>
        callAs(api, IDENTITY_RENAME_PASSKEY, { credentialId, label, clientRequestId: requestId, stepUpApprovalId }, renamed),
      t('saved'),
    );
  }

  function choose(credentialId: string, method: 'code' | 'passkey', element: HTMLFormElement) {
    const data = new FormData(element);
    const purposes = encodePurposes(PASSKEY_PURPOSES.filter((purpose) => data.get(`purpose-${purpose}`) === 'on'));
    return confirmed(
      element,
      method,
      (requestId) => purposesStepUp(credentialId, purposes, requestId),
      (requestId, stepUpApprovalId) =>
        callAs(api, IDENTITY_SET_PASSKEY_PURPOSES, { credentialId, purposes, clientRequestId: requestId, stepUpApprovalId }, renamed),
      t('purposesSaved'),
    );
  }

  function secondStep(on: boolean, method: 'code' | 'passkey', element: HTMLFormElement) {
    return confirmed(
      element,
      method,
      (requestId) => secondStepStepUp(on, requestId),
      (requestId, stepUpApprovalId) =>
        callAs(
          api,
          IDENTITY_SET_PASSKEY_SECOND_STEP,
          { on, clientRequestId: requestId, stepUpApprovalId },
          z.object({ secondStep: z.boolean() }),
        ),
      t('secondStepSaved'),
    );
  }

  if (resource.status === 'loading') return <Loading />;
  if (resource.status === 'failed') return <Failure result={resource.failure} retry={reload} />;
  const list = resource.data;
  if (!list) return null;
  const problemText = problem === 'invalidName' ? t('invalidName') : problem === 'invalidCode' ? t('invalidCode') : null;
  const open = (next: Editing) => (setNote(null), setFailure(null), setProblem(null), setEditing(next));

  /** The code field and the two ways to confirm, shared by every change here. */
  function confirmForm(onConfirm: (method: 'code' | 'passkey', element: HTMLFormElement) => void, fields: ReactNode) {
    return (
      <form
        ref={form}

        noValidate
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          onConfirm('code', event.currentTarget);
        }}
      >
        {fields}
        <Field
          label={t('codeField')}
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          disabled={busy}
          data-security-sensitive="true"
        />
        {problemText && (
          <p className="lt-hint" role="alert">
            {problemText}
          </p>
        )}
        <div className="lt-actions">
          <Button tone="primary" type="submit" disabled={busy}>
            {busy ? t('working') : t('save')}
          </Button>
          <Button tone="secondary" disabled={busy} onClick={() => form.current && onConfirm('passkey', form.current)}>
            {t('savePasskey')}
          </Button>
          <Button tone="quiet" disabled={busy} onClick={() => (setEditing(null), setProblem(null))}>
            {t('cancel')}
          </Button>
        </div>
      </form>
    );
  }

  const usedFor = (purposes: readonly PasskeyPurpose[]) =>
    t('usedFor', { list: purposes.length === 0 ? t('everyAction') : purposes.map((purpose) => t(purpose)).join(', ') });

  return (
    <section
      data-testid="security__passkey-names"

      aria-label={t('title')}
      lang={languageFor('title')}
    >
      <h2>{t('title')}</h2>
      <p>{t('body')}</p>
      <p className="lt-hint">{list.maxPerAccount === null ? t('noLimit') : t('limit', { count: list.maxPerAccount })}</p>
      {note && (
        <p className="lt-hint" role="status">
          {note}
        </p>
      )}
      {failure && <Failure result={failure} />}
      <div role="group" aria-label={t('secondStepTitle')}>
        <h3>{t('secondStepTitle')}</h3>
        <p>{list.secondStep ? t('secondStepOn') : list.passkeys.length === 0 ? t('secondStepNeedsPasskey') : t('secondStepOff')}</p>
        {editing?.kind === 'secondStep' ? (
          confirmForm((method, element) => void secondStep(!list.secondStep, method, element), null)
        ) : list.secondStep || list.passkeys.length > 0 ? (
          <Button tone="secondary" onClick={() => open({ kind: 'secondStep' })}>
            {list.secondStep ? t('turnOff') : t('turnOn')}
          </Button>
        ) : null}
      </div>
      {list.passkeys.length === 0 ? (
        <EmptyState title={t('empty')} />
      ) : (
        <ul data-testid="security__rows">
          {list.passkeys.map((key) => (
            <li
              key={key.credentialId}
              data-testid="security__row"
              data-editing={editing && 'credentialId' in editing && editing.credentialId === key.credentialId ? '' : undefined}
            >
              <div>
                <strong>{key.label ?? t('unnamed')}</strong>{' '}
                <span data-testid="security__ref" className="lt-ref">
                  {t(key.kind)}
                </span>
                <span className="lt-hint">
                  {' · '}
                  {t('added', { time: stamp(key.createdAt, timeZone) })}
                  {' · '}
                  {key.lastUsedAt ? t('lastUsed', { time: stamp(key.lastUsedAt, timeZone) }) : t('neverUsed')}
                </span>
                <span>{usedFor(key.purposes)}</span>
              </div>
              {editing?.kind === 'rename' && editing.credentialId === key.credentialId ? (
                confirmForm(
                  (method, element) => void rename(key.credentialId, method, element),
                  <Field label={t('nameField')} name="name" maxLength={64} defaultValue={key.label ?? ''} required disabled={busy} />,
                )
              ) : editing?.kind === 'purposes' && editing.credentialId === key.credentialId ? (
                confirmForm(
                  (method, element) => void choose(key.credentialId, method, element),
                  <fieldset>
                    <legend>{t('purposesLegend')}</legend>
                    <p className="lt-hint">{t('purposesHint')}</p>
                    {PASSKEY_PURPOSES.map((purpose) => (
                      <label key={purpose}>
                        <input
                          type="checkbox"
                          name={`purpose-${purpose}`}
                          defaultChecked={key.purposes.includes(purpose)}
                          disabled={busy}
                        />
                        {t(purpose)}
                      </label>
                    ))}
                  </fieldset>,
                )
              ) : (
                <>
                  <Button
                    tone="secondary"
                    aria-label={t('renameLabel', { id: key.label ?? key.credentialId })}
                    onClick={() => open({ kind: 'rename', credentialId: key.credentialId })}
                  >
                    {t('rename')}
                  </Button>
                  <Button
                    tone="secondary"
                    aria-label={t('chooseLabel', { id: key.label ?? key.credentialId })}
                    onClick={() => open({ kind: 'purposes', credentialId: key.credentialId })}
                  >
                    {t('choose')}
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="lt-actions">
        <Button tone="secondary" onClick={reload}>
          {t('refresh')}
        </Button>
      </div>
    </section>
  );
}
