import { useState } from 'react';
import { passkeyRegisteredSchema } from '@intafaced/contracts/identity-account-room';
import { IDENTITY_WEBAUTHN_REGISTER_OPTIONS, IDENTITY_WEBAUTHN_REGISTER_VERIFY } from '@intafaced/contracts/identity-webauthn-procedures';
import { callAs, type ApiClient, type ApiResult } from '../../shared/api';
import { useFailureWords } from '../../shared/failure-words';
import { useRoomAbort } from '../../shared/room-abort';
import { useSession } from '../session';
import { securityCopy } from './security-copy';
import {
  actionBlocked,
  finishSecurity,
  isPreEffectRefusal,
  readSecurity,
  saveSecurity,
  securitySessionLock,
  type SecurityRecord,
} from './security-guards';
import { nativeRegistration, registrationFor, registrationPayload } from './security-webauthn';

type Added =
  | { kind: 'added' }
  | { kind: 'problem'; problem: 'unsupported' | 'locks' | 'another' | 'storage' | 'unknownBody' | 'cancelled' | 'ceremonyFailed' }
  | { kind: 'refused'; answer: Extract<ApiResult<unknown>, { ok: false }> };

async function register(api: ApiClient, owner: string, signal: AbortSignal): Promise<Added> {
  const before = readSecurity(owner);
  if (before.failed) return { kind: 'problem', problem: 'storage' };
  if (actionBlocked(before, 'register')) return { kind: 'problem', problem: 'unknownBody' };
  const options = await callAs(api, IDENTITY_WEBAUTHN_REGISTER_OPTIONS, undefined, registrationFor(owner), { signal });
  if (!options.ok) return { kind: 'refused', answer: options };
  let payload: ReturnType<typeof registrationPayload>;
  try {
    payload = registrationPayload(await navigator.credentials.create(nativeRegistration(options.data, signal)));
  } catch (error) {
    const stopped = error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'AbortError');
    return { kind: 'problem', problem: stopped ? 'cancelled' : 'ceremonyFailed' };
  }
  if (!payload) return { kind: 'problem', problem: 'ceremonyFailed' };
  if (signal.aborted) return { kind: 'problem', problem: 'cancelled' };
  const record: SecurityRecord = {
    owner,
    requestId: crypto.randomUUID(),
    kind: 'register',
    state: 'sent',
    createdAt: new Date().toISOString(),
    credential: payload.rawId,
  };
  if (!saveSecurity(record)) return { kind: 'problem', problem: 'storage' };
  const { rawId } = payload;
  const answer = await callAs(
    api,
    IDENTITY_WEBAUTHN_REGISTER_VERIFY,
    payload,
    passkeyRegisteredSchema.refine((value) => value.credentialId === rawId),
  );
  if (!answer.ok && !isPreEffectRefusal('register', answer)) return { kind: 'problem', problem: 'unknownBody' };
  finishSecurity(record);
  return answer.ok ? { kind: 'added' } : { kind: 'refused', answer };
}

export function useAddPasskey(onSettled: () => void) {
  const { api, userId } = useSession();
  const { t } = securityCopy.useCopy();
  const failureWords = useFailureWords();
  const alive = useRoomAbort();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function add() {
    const signal = alive.current?.signal;
    if (busy || !userId || !signal) return;
    setProblem(null);
    if (!window.isSecureContext || !window.PublicKeyCredential || !navigator.credentials?.create) return setProblem(t('unsupported'));
    if (!navigator.locks) return setProblem(t('locks'));
    setBusy(true);
    const result = await navigator.locks.request(securitySessionLock(userId), { ifAvailable: true }, async (lock): Promise<Added> =>
      lock ? register(api, userId, signal) : { kind: 'problem', problem: 'another' },
    );
    if (signal.aborted) return;
    setBusy(false);
    if (result.kind === 'problem') setProblem(t(result.problem));
    if (result.kind === 'refused') setProblem(failureWords(result.answer).body);
    const heldAlready = result.kind === 'refused' && result.answer.code === 'identity.step_up_required';
    if (result.kind === 'added' || heldAlready || (result.kind === 'problem' && result.problem === 'unknownBody')) onSettled();
  }
  return { add, busy, problem, label: t('add') };
}
