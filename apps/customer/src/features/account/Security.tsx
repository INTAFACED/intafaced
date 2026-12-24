import '@intafaced/ui/app/parts-account.css';
import '@intafaced/ui/app/parts-wayin.css';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Col, Grid, Note, useAppProduct } from '@intafaced/ui/app';
import { AppScope } from '../../shared/app-system';
import { OfficialChannels } from '../public';
import { SecurityLog, SecurityPanels, type SecuritySheet } from './SecurityPanels';
import { SecurityDesk } from './SecurityDesk';
import { securityPanelsCopy } from './security-panels-copy';
import { StaffAccessPart } from './StaffAccess';
import { flushSync } from 'react-dom';
import { passkeyRegisteredSchema, totpConfirmedSchema } from '@intafaced/contracts/identity-account-room';
import { useSession } from '../session';
import { currentReturnLocation, navigate, useReturnLocation } from '../../app/location';
import { safeReturnTo } from '../../app/navigation';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { Button, Checkbox, Failure, Field, Loading, Sheet } from './security-parts';
import { IdentitySessions } from './IdentitySessions';
import { ApiKeyRecords } from './ApiKeyRecords';
import { ChangePassword } from './ChangePassword';
import { Authenticator } from './Authenticator';
import { SetupCode } from './SetupCode';
import { PasskeyNames } from './PasskeyNames';
import { SigninMethods } from './SigninMethods';
import { RecoveryKeys } from './RecoveryKeys';
import { AntiPhishing } from './AntiPhishing';
import { SecurityChecklist } from './SecurityChecklist';
import { Devices } from './Devices';
import { SessionLimits } from './SessionLimits';
import { CloseAccount } from './CloseAccount';
import { FreezeAccount } from './FreezeAccount';
import { CompromiseDeviceReview } from './CompromiseDeviceReview';
import { CompromisedSheet } from './Compromised';
import { SecurityLock } from './SecurityLock';
import { MfaResetWaiting } from './MfaResetWaiting';
import { TrustedDevices } from './TrustedDevices';
import { DeviceSigningKey } from './DeviceSigningKey';
import { securityCopy as copy } from './security-copy';
import { refusalCopy } from '../../data/refusals';
import {
  actionBlocked,
  familyBlocked,
  finishSecurity,
  finishSignOut,
  isPreEffectRefusal,
  passkeysIn,
  prepareSecurity,
  readSecurity,
  saveSecurity,
  securityKey,
  securitySessionLock,
  stepUpKind,
  type Passkey,
  type SecurityJournal,
  type SecurityKind,
  type SecurityRecord,
} from './security-guards';
import { nativeRegistration, registrationFor, registrationPayload } from './security-webauthn';
import { stamp } from '../../shared/time';
import { usePreferences } from '../../shared/preferences';
import { VerifyEmail } from './VerifyEmail';
import { SecurityStepUpSheet, type FactorStepUpApproval } from './SecurityStepUpSheet';
import type { StepUpBegin } from './security-step-up';
import {
  IDENTITY_WEBAUTHN_REMOVE,
  IDENTITY_WEBAUTHN_REGISTER_OPTIONS,
  IDENTITY_WEBAUTHN_LIST,
  IDENTITY_WEBAUTHN_REGISTER_VERIFY,
} from '@intafaced/contracts/identity-webauthn-procedures';
import { IDENTITY_TOTP_ENROL, IDENTITY_TOTP_CONFIRM } from '@intafaced/contracts/identity-totp-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';
import { IDENTITY_AUTH_LOGOUT_ALL } from '@intafaced/contracts/identity-auth-procedures';
import { callAs } from '../../shared/api';
import { useMounted, useEventListener, useWhenSet } from '../../shared/outside';
import { useLifetime } from '../../shared/lifetime';
import { RefusalReference } from '../../shared/refusal-reference';

type Problem = 'changed' | 'keyChanged' | 'setupChanged' | 'storage' | 'another' | 'locks' | 'unsupported' | 'cancelled' | 'ceremonyFailed';
type Original = {
  owner: string;
  actor: string;
  kind: SecurityKind;
  credential?: Passkey;
  limit: number;
  requestId: string;
  stepUp?: FactorStepUpApproval;
};
type Setup = {
  original: Original;
  record: SecurityRecord;
  data: ProcedureOutput<typeof IDENTITY_TOTP_ENROL>;
  confirmed: boolean;
  outcomeUnknown?: boolean;
};
const recoveryCodesShown = (setup: Setup): boolean => setup.confirmed || setup.outcomeUnknown === true;
type Response = {
  original: Original;
  record?: SecurityRecord;
  answer: ApiResult<unknown>;
  receipt?: 'registered' | 'removed' | 'notRemoved' | 'confirmationAccepted';
  guardRetained?: boolean;
  unconfirmed?: boolean;
};
const HASH_SHEETS: Readonly<Record<string, SecuritySheet>> = {
  password: { name: 'password' },
  devices: { name: 'devices' },
  authenticator: { name: 'authenticator' },
  passkeys: { name: 'passkeys' },
};
const emptyJournal: SecurityJournal = { records: [], failed: false };

export type SecurityPart = 'staff-access' | 'compromised';

export function securityPart(search: string): SecurityPart | undefined {
  const at = new URLSearchParams(search).get('at');
  return at === 'staff-access' || at === 'compromised' ? at : undefined;
}

export function Security({ at }: { at?: SecurityPart } = {}) {
  const { api, userId, clear, session, subAccountWaiting } = useSession();
  const actor = userId ? `${userId}:${session?.subAccountId ?? ''}` : null;
  const waiting = subAccountWaiting === true;
  const { t, Copy, languageFor, requestedLocale } = copy.useCopy();
  const p = securityPanelsCopy.useCopy().t;
  const desktop = useAppProduct() === 'desktop';
  const { timeZone } = usePreferences();
  const [sheet, setSheet] = useState<SecuritySheet | null>(null);
  const [{ revision, checkedAt }, setRead] = useState(() => ({ revision: 0, checkedAt: Date.now() }));
  const refresh = () => setRead((read) => ({ revision: read.revision + 1, checkedAt: Date.now() }));
  const hash = useReturnLocation().split('#')[1] ?? null;
  useWhenSet((hash && HASH_SHEETS[hash]) || null, setSheet);
  const [limit, setLimit] = useState(50),
    [busy, setBusy] = useState(false),
    [review, setReview] = useState<Original | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null),
    [response, setResponse] = useState<Response | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null),
    [code, setCode] = useState(''),
    [showKey, setShowKey] = useState(false);
  const [seatVersion, setSeatVersion] = useState(0);
  const [activeStage, setActiveStage] = useState<{ intent: Original; record: SecurityRecord } | null>(null);
  const [stored, setStored] = useState<{ owner: string | null; value: SecurityJournal }>(() => ({
    owner: userId,
    value: userId ? readSecurity(userId) : emptyJournal,
  }));
  const mounted = useMounted();
  const running = useRef(false),
    original = useRef<Original | null>(null),
    controller = useRef<AbortController | null>(null);
  const setupHeading = useRef<HTMLHeadingElement | null>(null);
  const authenticatorHeading = useRef<HTMLHeadingElement | null>(null);
  const [codesKept, setCodesKept] = useState(false);
  const [codesSetup, setCodesSetup] = useState(setup);
  if (codesSetup !== setup) {
    setCodesSetup(setup);
    setCodesKept(false);
  }
  const [stepUp, setStepUp] = useState<Response | null>(null);
  const [passkeyRevision, setPasskeyRevision] = useState(0);
  const [methodsRevision, setMethodsRevision] = useState(0);
  const methodsChanged = () => {
    setMethodsRevision((value) => value + 1);
    refresh();
  };
  const setupFocus = useRef<{
    intent: Original;
    origin: Element | null;
    pending: boolean;
    moved: boolean;
    readyRequest?: string;
  } | null>(null);
  const current = useRef({ userId, actor, api, waiting });
  const clientVersion = useRef({ api, value: 0 });
  if (clientVersion.current.api !== api) clientVersion.current = { api, value: clientVersion.current.value + 1 };
  current.current = { userId, actor, api, waiting };
  const listOpen = sheet?.name === 'passkeys';
  const { resource, reload } = useResource(
    (signal) =>
      userId && listOpen
        ? callAs(api, IDENTITY_WEBAUTHN_LIST, { limit }, passkeysIn(limit), { signal })
        : Promise.resolve({ ok: true as const, data: [] }),
    `security-credentials:${listOpen}:${userId}:${clientVersion.current.value}:${limit}`,
  );
  const passkeysChanged = () => {
    reload();
    setPasskeyRevision((value) => value + 1);
    methodsChanged();
  };
  useLifetime(() => controller.current?.abort(), userId);
  useEventListener<StorageEvent>(window, 'storage', (event) => {
    if (userId && (event.key === securityKey(userId) || event.key === null)) setStored({ owner: userId, value: readSecurity(userId) });
  });
  useEventListener<FocusEvent>(document, 'focusin', (event) => {
    const waiting = setupFocus.current;
    if (waiting?.pending && event.target !== waiting.origin && event.target !== document.body) waiting.moved = true;
  });
  useWhenSet(sheet, () => {
    const waiting = setupFocus.current;
    if (waiting?.pending) setupFocus.current = { ...waiting, origin: document.activeElement, moved: false };
  });
  useEventListener(document, 'pointerdown', () => {
    if (setupFocus.current?.pending) setupFocus.current.moved = true;
  });
  const [seenActor, setSeenActor] = useState({ api, actor, waiting });
  if (seenActor.actor !== actor || seenActor.waiting !== waiting || (seenActor.api !== api && !api.canWrite())) {
    setSeenActor({ api, actor, waiting });
    setSetup(null);
    setCode('');
    setShowKey(false);
    setReview(null);
    setActiveStage(null);
    setStepUp(null);
    setupFocus.current = null;
    original.current = null;
    controller.current?.abort();
    if (userId) setStored({ owner: userId, value: readSecurity(userId) });
  } else if (seenActor.api !== api) {
    setSeenActor({ api, actor, waiting });
  }
  const journal = stored.owner === userId ? stored.value : userId ? readSecurity(userId) : emptyJournal;
  const same = (intent: Original) =>
    mounted.current &&
    current.current.actor === intent.actor &&
    !current.current.waiting &&
    current.current.api.canWrite() &&
    original.current === intent;
  const sameActor = (intent: Original) =>
    mounted.current && current.current.actor === intent.actor && !current.current.waiting && current.current.api.canWrite();
  function sync(owner: string) {
    if (mounted.current && current.current.userId === owner) setStored({ owner, value: readSecurity(owner) });
  }
  const visibleSetup =
    setup &&
    sameActor(setup.original) &&
    journal.records.some((row) => row.requestId === setup.record.requestId && row.state === 'prepared')
      ? setup
      : null;
  const codesShown = visibleSetup ? recoveryCodesShown(visibleSetup) : false;
  useWhenSet(visibleSetup?.record.requestId ?? null, () => {
    const waiting = setupFocus.current;
    if (!visibleSetup || waiting?.readyRequest !== visibleSetup.record.requestId || waiting.intent !== visibleSetup.original) return;
    setupFocus.current = null;
    if (!waiting.moved && same(visibleSetup.original)) setupHeading.current?.focus();
  });
  const sending = (_intent: Original, signal?: AbortSignal) => (signal ? { signal } : {});
  const blocked = (kind: SecurityKind) => !userId || busy || waiting || actionBlocked(journal, kind);
  function open(kind: SecurityKind, credential?: Passkey) {
    if (!actor || !userId || blocked(kind) || running.current) return;
    const latest = readSecurity(userId);
    setStored({ owner: userId, value: latest });
    if (actionBlocked(latest, kind)) return;
    const intent: Original = {
      owner: userId,
      actor,
      kind,
      credential: credential ? { ...credential } : undefined,
      limit,
      requestId: crypto.randomUUID(),
    };
    original.current = intent;
    setupFocus.current = kind === 'setup' ? { intent, origin: document.activeElement, pending: false, moved: false } : null;
    setReview(intent);
    setProblem(null);
    setResponse(null);
  }
  function makeRecord(intent: Original, kind = intent.kind, credential?: string, setupRequest?: string): SecurityRecord {
    return {
      owner: intent.owner,
      requestId: crypto.randomUUID(),
      kind,
      state: 'sent',
      createdAt: new Date().toISOString(),
      ...(credential ? { credential } : {}),
      ...(setupRequest ? { setupRequest } : {}),
    };
  }
  function save(intent: Original, record: SecurityRecord) {
    if (!same(intent)) return false;
    if (!saveSecurity(record)) {
      sync(intent.owner);
      setProblem('storage');
      return false;
    }
    sync(intent.owner);
    setActiveStage({ intent, record });
    return same(intent);
  }
  function known(intent: Original, record: SecurityRecord, answer: ApiResult<unknown>, receipt?: Response['receipt']) {
    if (!same(intent)) return false;
    let guardRetained = false;
    const unconfirmed = !answer.ok && !isPreEffectRefusal(record.kind, answer);
    if (!unconfirmed) guardRetained = !(record.kind === 'logout' && answer.ok ? finishSignOut(record) : finishSecurity(record));
    sync(intent.owner);
    setResponse({ original: intent, record, answer, receipt, guardRetained, unconfirmed });
    if (guardRetained) setProblem('storage');
    return !guardRetained;
  }
  function settleOriginalRefusal(record: SecurityRecord, answer: ApiResult<unknown>) {
    if (isPreEffectRefusal(record.kind, answer)) finishSecurity(record);
  }
  async function coordinated(intent: Original, task: () => Promise<void>) {
    if (running.current || !same(intent)) {
      if (mounted.current) setProblem('changed');
      return;
    }
    running.current = true;
    setBusy(true);
    setReview(null);
    setProblem(null);
    setResponse(null);
    try {
      if (!navigator.locks) {
        setProblem('locks');
        return;
      }
      await navigator.locks.request(securitySessionLock(intent.owner), { ifAvailable: true }, async (lock) => {
        if (!same(intent)) return;
        if (!lock) {
          setProblem('another');
          return;
        }
        const latest = readSecurity(intent.owner);
        sync(intent.owner);
        if (actionBlocked(latest, intent.kind)) {
          if (latest.failed) setProblem('storage');
          return;
        }
        await task();
      });
    } catch {
      if (same(intent)) {
        sync(intent.owner);
        setProblem('storage');
      }
    } finally {
      running.current = false;
      if (setupFocus.current?.intent === intent && !setupFocus.current.readyRequest) setupFocus.current = null;
      if (mounted.current) {
        setBusy(false);
        setActiveStage(null);
      }
    }
  }
  async function addPasskey(intent: Original) {
    if (!window.isSecureContext || !window.PublicKeyCredential || !navigator.credentials?.create) {
      setProblem('unsupported');
      return;
    }
    const abort = new AbortController();
    controller.current = abort;
    const preparation = makeRecord(intent, 'options');
    if (!save(intent, preparation)) return;
    const options = await callAs(
      current.current.api,
      IDENTITY_WEBAUTHN_REGISTER_OPTIONS,
      intent.stepUp ? { label: '', ...intent.stepUp } : undefined,
      registrationFor(intent.owner),
      sending(intent, abort.signal),
    );
    if (!same(intent)) {
      settleOriginalRefusal(preparation, options);
      return;
    }
    if (!known(intent, preparation, options)) return;
    if (!options.ok) return;
    let payload: ReturnType<typeof registrationPayload>;
    try {
      const credential = await navigator.credentials.create(nativeRegistration(options.data, abort.signal));
      if (!same(intent)) return;
      payload = registrationPayload(credential);
      if (!payload) {
        setProblem('ceremonyFailed');
        return;
      }
    } catch (error) {
      if (same(intent)) setProblem(error instanceof DOMException && error.name === 'NotAllowedError' ? 'cancelled' : 'ceremonyFailed');
      return;
    }
    const registration = makeRecord(intent, 'register', payload.rawId);
    if (!save(intent, registration)) return;
    const answer = await callAs(
      current.current.api,
      IDENTITY_WEBAUTHN_REGISTER_VERIFY,
      intent.stepUp ? { ...payload, label: '', ...intent.stepUp } : payload,
      passkeyRegisteredSchema.refine((value) => value.credentialId === payload!.rawId),
      sending(intent, abort.signal),
    );
    if (!same(intent)) {
      settleOriginalRefusal(registration, answer);
      if (answer.ok && mounted.current) passkeysChanged();
      return;
    }
    known(intent, registration, answer, answer.ok ? 'registered' : undefined);
    if (answer.ok) passkeysChanged();
  }
  async function removePasskey(intent: Original) {
    if (!intent.credential) return;
    const abort = new AbortController();
    controller.current = abort;
    const fresh = await callAs(current.current.api, IDENTITY_WEBAUTHN_LIST, { limit: intent.limit }, passkeysIn(intent.limit), {
      signal: abort.signal,
    });
    if (!same(intent)) {
      if (mounted.current) setProblem('changed');
      return;
    }
    if (!fresh.ok) {
      setResponse({ original: intent, answer: fresh });
      return;
    }
    if (!fresh.data.some((row) => row.credentialId === intent.credential!.credentialId && row.createdAt === intent.credential!.createdAt)) {
      setProblem('keyChanged');
      passkeysChanged();
      return;
    }
    const record = makeRecord(intent, 'remove', intent.credential.credentialId);
    if (!save(intent, record)) return;
    const answer = await current.current.api.call(
      IDENTITY_WEBAUTHN_REMOVE,
      { credentialId: intent.credential.credentialId, ...intent.stepUp },
      sending(intent, abort.signal),
    );
    if (!same(intent)) {
      settleOriginalRefusal(record, answer);
      if (answer.ok && mounted.current) passkeysChanged();
      return;
    }
    known(intent, record, answer, answer.ok ? (answer.data.removed ? 'removed' : 'notRemoved') : undefined);
    if (answer.ok && answer.data.removed && fresh.data.length === 1) toSignIn();
    else if (answer.ok) passkeysChanged();
  }
  async function startSetup(intent: Original) {
    const record = makeRecord(intent, 'setup');
    if (!save(intent, record)) return;
    setSetup(null);
    setCode('');
    setShowKey(false);
    const answer = await current.current.api.call(IDENTITY_TOTP_ENROL, intent.stepUp ?? undefined, sending(intent));
    if (!same(intent)) {
      settleOriginalRefusal(record, answer);
      return;
    }
    if (!answer.ok) {
      known(intent, record, answer);
      return;
    }
    if (!prepareSecurity(record)) {
      sync(intent.owner);
      setProblem('storage');
      return;
    }
    const prepared = { ...record, state: 'prepared' as const };
    sync(intent.owner);
    if (setupFocus.current?.intent === intent) setupFocus.current.readyRequest = prepared.requestId;
    setSetup({ original: intent, record: prepared, data: answer.data, confirmed: false });
    setResponse(null);
  }
  async function confirmSetup(event: FormEvent) {
    event.preventDefault();
    const prepared = visibleSetup,
      entered = code;
    if (!prepared || prepared.confirmed || blocked('confirm') || !/^[0-9]{6}$/.test(entered)) return;
    const intent: Original = { ...prepared.original, kind: 'confirm', requestId: crypto.randomUUID() };
    original.current = intent;
    await coordinated(intent, async () => {
      const latest = readSecurity(intent.owner);
      if (latest.failed || !latest.records.some((row) => row.requestId === prepared.record.requestId && row.state === 'prepared')) {
        setSetup(null);
        setCode('');
        setShowKey(false);
        setProblem(latest.failed ? 'storage' : 'setupChanged');
        return;
      }
      const record = makeRecord(intent, 'confirm', undefined, prepared.record.requestId);
      if (!save(intent, record)) return;
      const answer = await callAs(
        current.current.api,
        IDENTITY_TOTP_CONFIRM,
        { secret: prepared.data.secret, code: entered, ...intent.stepUp },
        totpConfirmedSchema,
        { ...sending(intent), keepSessionFor: ['auth.mfa_invalid'] },
      );
      if (!same(intent)) {
        settleOriginalRefusal(record, answer);
        if ((answer.ok || answer.reason === 'uncertain') && mounted.current) methodsChanged();
        if (answer.ok && sameActor(intent)) setSetup({ ...prepared, confirmed: true });
        else if (!answer.ok && answer.reason === 'uncertain' && sameActor(intent)) setSetup({ ...prepared, outcomeUnknown: true });
        return;
      }
      known(intent, record, answer, answer.ok ? 'confirmationAccepted' : undefined);
      setCode('');
      if (answer.ok) {
        setShowKey(false);
        setSetup({ ...prepared, confirmed: true });
        methodsChanged();
      } else if (answer.reason === 'uncertain') {
        setSetup({ ...prepared, outcomeUnknown: true });
        methodsChanged();
      }
    });
  }
  async function logoutAll(intent: Original) {
    const record = makeRecord(intent, 'logout');
    if (!save(intent, record)) return;
    flushSync(() => setSeatVersion((value) => value + 1));
    if (!same(intent)) return;
    const answer = await current.current.api.call(IDENTITY_AUTH_LOGOUT_ALL, undefined);
    if (!same(intent)) {
      settleOriginalRefusal(record, answer);
      return;
    }
    known(intent, record, answer);
    if (answer.ok) {
      setSetup(null);
      setCode('');
      setShowKey(false);
      toSignIn();
    }
  }
  function toSignIn() {
    clear();
    navigate(`/login?redirect=${encodeURIComponent(safeReturnTo(currentReturnLocation()))}`, true);
  }
  function codesSaved() {
    const saved = visibleSetup;
    if (!saved || !recoveryCodesShown(saved) || !codesKept) return;
    if (finishSecurity(saved.record)) sync(saved.record.owner);
    setSetup(null);
    setShowKey(false);
    setCode('');
    setCodesKept(false);
    setResponse(null);
    authenticatorHeading.current?.focus();
  }
  function dispatch(intent: Original) {
    return intent.kind === 'options'
      ? addPasskey(intent)
      : intent.kind === 'remove'
        ? removePasskey(intent)
        : intent.kind === 'setup'
          ? startSetup(intent)
          : logoutAll(intent);
  }
  function stepUpRequestFor(refused: Response, clientRequestId: string): StepUpBegin {
    const kind = stepUpKind(refused.record?.kind);
    if (kind === 'remove') {
      const credentialId = refused.original.credential?.credentialId ?? '';
      return {
        scope: 'identity.step_up.passkey_remove',
        purpose: 'account.passkey.remove',
        target: credentialId,
        fields: { credentialId, clientRequestId },
      };
    }
    if (kind === 'setup') {
      return {
        scope: 'identity.step_up.totp_add',
        purpose: 'account.totp.add',
        target: clientRequestId,
        fields: { clientRequestId },
      };
    }
    return {
      scope: 'identity.step_up.passkey_add',
      purpose: 'account.passkey.add',
      target: clientRequestId,
      fields: { label: '', clientRequestId },
    };
  }
  async function afterStepUp(refused: Response, approval: FactorStepUpApproval): Promise<ApiResult<null>> {
    const kind = stepUpKind(refused.record?.kind);
    if (!kind || !userId || running.current || !sameActor(refused.original)) {
      return { ok: false, reason: 'invalid_response', message: t('stepUpChanged') };
    }
    setStepUp(null);
    const intent: Original = { ...refused.original, kind, requestId: crypto.randomUUID(), stepUp: approval };
    original.current = intent;
    await coordinated(intent, () => dispatch(intent));
    return { ok: true, data: null };
  }
  function confirmReview() {
    const intent = review;
    if (!intent) return;
    if (setupFocus.current?.intent === intent) setupFocus.current.pending = true;
    if (intent.kind === 'options') setSheet({ name: 'passkeys' });
    if (intent.kind === 'setup') setSheet({ name: 'authenticator' });
    void coordinated(intent, () => dispatch(intent));
  }
  function references(owner: string | undefined, request?: string, credential?: string) {
    if (!owner && !request && !credential) return null;
    return (
      <dl>
        {owner && (
          <div>
            <dt>
              <Copy k="owner" />
            </dt>
            <dd lang="zxx">{owner}</dd>
          </div>
        )}
        {credential && (
          <div>
            <dt>
              <Copy k="credential" />
            </dt>
            <dd lang="zxx">{credential}</dd>
          </div>
        )}
        {request && (
          <div>
            <dt>
              <Copy k="request" />
            </dt>
            <dd lang="zxx">{request}</dd>
          </div>
        )}
      </dl>
    );
  }
  const kindLabel = (kind: SecurityKind) =>
    kind === 'remove' ? 'removeKind' : kind === 'confirm' ? 'confirmKind' : kind === 'logout' ? 'logoutKind' : kind;
  const currentResponse = response && sameActor(response.original) ? response : null;
  const secondFactor = refusalCopy('auth.mfa_required');
  const sessionBlocked = familyBlocked(journal, 'sessions');
  const uncertainty = journal.records.filter((row) => row.state === 'sent');
  const closeSheet = () => {
    setSheet(null);
    refresh();
    if (hash) navigate('/uc/safe', true);
  };
  const sessionsChanged = () => setSeatVersion((value) => value + 1);
  const outcome =
    uncertainty.length > 0 || problem || journal.failed || (currentResponse && (!currentResponse.answer.ok || currentResponse.receipt)) ? (
      <>
        {uncertainty.map((record) => {
          const preparation = record.kind === 'options' || record.kind === 'setup';
          const retained = currentResponse?.guardRetained && currentResponse.record?.requestId === record.requestId;
          const sending =
            busy &&
            activeStage !== null &&
            sameActor(activeStage.intent) &&
            activeStage.record.owner === record.owner &&
            activeStage.record.requestId === record.requestId &&
            activeStage.record.kind === record.kind;
          const heading = sending ? 'sent' : retained ? 'guardRetained' : preparation ? 'preparationUnknown' : 'unknown';
          return (
            <section key={record.requestId} data-testid="security__unknown" aria-label={t(heading)}>
              <h2>
                <Copy k={heading} />
              </h2>
              <p>
                <Copy k={kindLabel(record.kind)} />
              </p>
              <p>
                <Copy
                  k={
                    retained
                      ? 'guardBody'
                      : record.kind === 'options'
                        ? 'optionsBoundary'
                        : record.kind === 'setup'
                          ? 'setupBoundary'
                          : record.kind === 'logout'
                            ? 'logoutUnknownBody'
                            : 'unknownBody'
                  }
                />
              </p>
              {references(record.owner, record.requestId, record.credential)}
              {!preparation && (
                <p className="app-label app-t2">
                  <Copy k="lookup" />
                </p>
              )}
              <a href="/support" className="app-safe__link">
                <Copy k="support" />
              </a>
            </section>
          );
        })}

        {(problem || journal.failed) && (
          <p data-testid="notice" className="app-label app-t2" role="status">
            <Copy k={journal.failed ? 'storage' : problem!} />
          </p>
        )}

        {currentResponse &&
          (currentResponse.answer.ok ? (
            currentResponse.receipt && (
              <section data-testid="notice" aria-label={t('receipt')}>
                <h2>
                  <Copy k="receipt" />
                </h2>
                <p role="status">
                  <Copy k={currentResponse.receipt} />
                </p>
                {references(currentResponse.original.owner, currentResponse.record?.requestId, currentResponse.record?.credential)}
              </section>
            )
          ) : (
            <div lang="und">
              {(currentResponse.answer.code === 'identity.step_up_required' || currentResponse.answer.code === 'auth.mfa_required') &&
              currentResponse.record &&
              isPreEffectRefusal(currentResponse.record.kind, currentResponse.answer) ? (
                <div data-testid="failure" className="app-label" role="status">
                  <h3>{secondFactor.title}</h3>
                  {stepUpKind(currentResponse.record?.kind) ? (
                    <p lang={languageFor('stepUpBody')}>{t('stepUpBody')}</p>
                  ) : (
                    <p>{secondFactor.body}</p>
                  )}
                  {stepUpKind(currentResponse.record?.kind) && (
                    <Button tone="primary" onClick={() => setStepUp(currentResponse)}>
                      <Copy k="stepUpConfirm" />
                    </Button>
                  )}
                  <a
                    className="app-safe__link"
                    href={`${secondFactor.action?.href ?? '/login'}?redirect=${encodeURIComponent('/uc/safe')}`}
                  >
                    {secondFactor.action?.label}
                  </a>
                </div>
              ) : (
                <Failure
                  result={currentResponse.unconfirmed ? { ...currentResponse.answer, reason: 'uncertain' } : currentResponse.answer}
                />
              )}
              {currentResponse.answer.code && <RefusalReference code={currentResponse.answer.code} />}
            </div>
          ))}
      </>
    ) : null;
  const inSheet = sheet?.name === 'passkeys' || sheet?.name === 'authenticator' ? outcome : null;
  const passkeysPart = (
    <section data-testid="security__passkeys" id="security-passkeys" aria-label={t('passkeys')}>
      <div className="app-safe__acts">
        <Button tone="secondary" disabled={blocked('options')} onClick={() => open('options')}>
          <Copy k="add" />
        </Button>
      </div>
      {resource.status === 'ready' && resource.data.length >= limit && (
        <p className="app-label app-t2">
          <Copy k="window" params={{ limit }} />
        </p>
      )}
      {resource.status === 'loading' ? (
        <Loading />
      ) : resource.status === 'failed' ? (
        <div lang="und">
          <Failure result={resource.failure} retry={reload} />
        </div>
      ) : resource.data.length === 0 ? (
        <div>
          <h3>
            <Copy k="empty" />
          </h3>
          <p className="app-label app-t2">
            <Copy k="emptyBody" />
          </p>
        </div>
      ) : (
        <ul data-testid="security__rows">
          {resource.data.map((key) => (
            <li key={key.credentialId} data-testid="security__row">
              <div>
                <time dateTime={key.createdAt} lang={requestedLocale}>
                  {t('added', { time: stamp(key.createdAt, timeZone) })}
                </time>
                <p data-testid="security__ref" data-sr-only="" lang="zxx">
                  {key.credentialId}
                </p>
                {key.transports && (
                  <p data-testid="security__ref" data-sr-only="" lang="zxx">
                    {key.transports.join(', ')}
                  </p>
                )}
              </div>
              <Button
                tone="secondary"
                disabled={blocked('remove')}
                aria-label={t('reviewCredential', { id: key.credentialId })}
                onClick={() => open('remove', key)}
              >
                <Copy k="reviewRemoval" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="app-safe__acts">
        <Button tone="secondary" onClick={reload}>
          <Copy k="refresh" />
        </Button>
        {resource.status === 'ready' && resource.data.length >= limit ? (
          limit < 200 ? (
            <Button tone="quiet" onClick={() => setLimit((value) => Math.min(200, value + 50))}>
              <Copy k="expand" />
            </Button>
          ) : (
            <p className="app-label app-t2">
              <Copy k="maximum" />
            </p>
          )
        ) : null}
      </div>
    </section>
  );
  const setupPart = (
    <section data-testid="security__authenticator" id="security-authenticator" aria-label={t('authenticator')}>
      <p>
        <Copy k="authenticatorBody" />
      </p>
      <p data-sr-only="" data-testid="security__announcement" role="status" aria-live="polite" aria-atomic="true">
        {visibleSetup && !codesShown ? <Copy k="setupReady" /> : null}
      </p>
      {visibleSetup ? (
        <div>
          <div>
            <h3 ref={setupHeading} tabIndex={-1}>
              <Copy k="continue" />
            </h3>
            {!codesShown && (
              <p className="app-label app-t2" aria-hidden="true">
                <Copy k="setupReady" />
              </p>
            )}
          </div>
          {!codesShown && (
            <>
              <p>
                <Copy k="setupBody" />
              </p>
              <div data-security-sensitive="true">
                <SetupCode value={visibleSetup.data.uri} label={t('qrLabel')} failed={t('qrFailed')} testId="security__setup-qr" />
              </div>
              <Button tone="secondary" onClick={() => setShowKey((value) => !value)}>
                <Copy k={showKey ? 'hideKey' : 'showKey'} />
              </Button>
              {showKey && (
                <div data-security-sensitive="true">
                  <Field label={t('setupKey')} lang="zxx" readOnly autoComplete="off" value={visibleSetup.data.secret} />
                  <details>
                    <summary>
                      <Copy k="uri" />
                    </summary>
                    <code data-testid="security__ref" className="app-addr" lang="zxx">
                      {visibleSetup.data.uri}
                    </code>
                  </details>
                </div>
              )}
              <form onSubmit={(event) => void confirmSetup(event)}>
                <Field
                  label={t('code')}
                  name="security-totp-confirm"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  required
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  data-security-sensitive="true"
                />
                <Button tone="primary" type="submit" disabled={blocked('confirm')}>
                  <Copy k="confirm" />
                </Button>
              </form>
            </>
          )}
          {visibleSetup.confirmed && (
            <p data-testid="notice" className="app-label app-t2" role="status">
              <Copy k="confirmationAccepted" />
            </p>
          )}
          {codesShown && (
            <div data-testid="security__recovery" data-security-sensitive="true">
              <h3>
                <Copy k="recoveryTitle" />
              </h3>
              {!visibleSetup.confirmed && (
                <p data-testid="notice" className="app-label app-t2" role="status">
                  <Copy k="recoveryUnknown" />
                </p>
              )}
              <p>
                <Copy k="recoveryOnce" />
              </p>
              <ul data-testid="recovery-codes" className="app-addr">
                {visibleSetup.data.recoveryCodes.map((value) => (
                  <li key={value} lang="zxx">
                    {value}
                  </li>
                ))}
              </ul>
              <Checkbox checked={codesKept} onCheckedChange={setCodesKept}>
                <Copy k="recoveryCheck" />
              </Checkbox>
              <Button tone="primary" disabled={!codesKept} onClick={codesSaved}>
                <Copy k="recoverySaved" />
              </Button>
            </div>
          )}
          <Button tone="secondary" disabled={blocked('setup')} onClick={() => open('setup')}>
            <Copy k="newSetup" />
          </Button>
        </div>
      ) : (
        <Button tone="primary" disabled={blocked('setup')} onClick={() => open('setup')}>
          <Copy k="start" />
        </Button>
      )}
      <p className="app-label app-t2">
        <Copy k="memory" />
      </p>
    </section>
  );
  const sessionsPart = (
    <section data-testid="security__card" id="security-sessions">
      {sessionBlocked && (
        <p className="app-label app-t2">
          <Copy k="blockedSessions" />
        </p>
      )}
      <fieldset data-testid="security__session-inspection" disabled={sessionBlocked}>
        <IdentitySessions key={`${userId}:${seatVersion}:${sessionBlocked ? 'readonly' : 'writable'}`} />
      </fieldset>
      {sessionBlocked && (
        <Button tone="secondary" onClick={() => setSeatVersion((value) => value + 1)}>
          <Copy k="inspectSessions" />
        </Button>
      )}
      <div>
        <p className="app-label app-t2">
          <Copy k="globalBody" />
        </p>
        <Button tone="secondary" disabled={blocked('logout')} onClick={() => open('logout')}>
          <Copy k="globalReview" />
        </Button>
      </div>
    </section>
  );
  const parts: Record<SecuritySheet['name'], () => ReactNode> = {
    methods: () => (
      <>
        <SigninMethods
          revision={passkeyRevision}
          start={sheet?.name === 'methods' ? (sheet.start ?? null) : null}
          onChanged={methodsChanged}
        />
        <VerifyEmail />
      </>
    ),
    passkeys: () => (
      <>
        {inSheet}
        {passkeysPart}
        <PasskeyNames revision={passkeyRevision} secondStep={sheet?.name === 'passkeys' && sheet.secondStep === true} />
        <p className="app-label app-t2">{t('explain')}</p>
      </>
    ),
    authenticator: () => (
      <>
        {inSheet}
        <h2 ref={authenticatorHeading} tabIndex={-1} data-sr-only="">
          <Copy k="authenticator" />
        </h2>
        {visibleSetup && setupPart}
        <Authenticator
          key={visibleSetup ? 'setup' : 'settled'}
          empty={visibleSetup ? null : setupPart}
          onChanged={(change) => {
            methodsChanged();
            if (change?.sessionsEnded) sessionsChanged();
          }}
        />
      </>
    ),
    codes: () => (
      <Authenticator
        help
        empty={
          <Note
            name={p('noAuthenticator')}
            sub={p('noAuthenticatorWords')}
            keys={
              <Button tone="secondary" disabled={blocked('setup')} onClick={() => open('setup')}>
                {p('setUp')}
              </Button>
            }
          />
        }
        onChanged={(change) => {
          methodsChanged();
          if (change?.sessionsEnded) sessionsChanged();
        }}
      />
    ),
    password: () => <ChangePassword onChanged={sessionsChanged} />,
    phishing: () => <AntiPhishing start={(sheet?.name === 'phishing' && sheet.start) || 'view'} />,
    recoveryKeys: () => <RecoveryKeys />,
    idle: () => <SessionLimits />,
    devices: () => (
      <>
        <Devices onChanged={sessionsChanged} />
        <CompromiseDeviceReview />
        <TrustedDevices remove={(sheet?.name === 'devices' && sheet.remove) || null} onChanged={sessionsChanged} />
        <DeviceSigningKey />
        {sessionsPart}
      </>
    ),
    lock: () => <SecurityLock start={(sheet?.name === 'lock' && sheet.start) || 'view'} />,
    freeze: () => (
      <>
        <FreezeAccount lift={sheet?.name === 'freeze' && sheet.lift === true} onChanged={refresh} />
        <CloseAccount />
      </>
    ),
    checklist: () => <SecurityChecklist revision={methodsRevision} />,
    events: () => (
      <>
        <SecurityLog />
        <ApiKeyRecords />
      </>
    ),
    channels: () => <OfficialChannels />,
  };
  return (
    <div lang={languageFor('title')}>
      <AppScope>
        <div data-room="security">
          {desktop ? (
            <SecurityDesk
              revision={revision}
              checkedAt={checkedAt}
              refresh={refresh}
              blocked={blocked}
              openSheet={setSheet}
              onSetup={() => open('setup')}
              onAddPasskey={() => open('options')}
              onSignOutEverywhere={() => open('logout')}
            >
              <MfaResetWaiting />
              {outcome && !inSheet && <div className="app-safe app-safe__panel sd-outcome">{outcome}</div>}
            </SecurityDesk>
          ) : (
            <Grid>
              <SecurityPanels
                revision={revision}
                checkedAt={checkedAt}
                refresh={refresh}
                blocked={blocked}
                openSheet={setSheet}
                onSetup={() => open('setup')}
                onAddPasskey={() => open('options')}
                onSignOutEverywhere={() => open('logout')}
              >
                <MfaResetWaiting />
                {outcome && !inSheet && (
                  <Col span={12}>
                    <div className="app-panel app-safe app-safe__panel">{outcome}</div>
                  </Col>
                )}
              </SecurityPanels>
            </Grid>
          )}
          {sheet && (
            <Sheet title={sheetTitle(sheet.name, p)} onClose={closeSheet}>
              {parts[sheet.name]()}
            </Sheet>
          )}
          {at === 'staff-access' && (
            <Sheet title={p('staff')} onClose={() => navigate('/uc/safe')}>
              <StaffAccessPart />
            </Sheet>
          )}
          {at === 'compromised' && <CompromisedSheet />}
          {stepUp && sameActor(stepUp.original) && (
            <SecurityStepUpSheet
              why={t('stepUpWhy')}
              requestId={stepUp.original.requestId}
              buildRequest={(id) => stepUpRequestFor(stepUp, id)}
              run={(approval) => afterStepUp(stepUp, approval)}
              onDone={() => setStepUp(null)}
              onCancel={() => setStepUp(null)}
            />
          )}

          {review && sameActor(review) && (
            <Sheet
              open
              title={t(
                review.kind === 'remove'
                  ? 'removeTitle'
                  : review.kind === 'setup'
                    ? 'startReview'
                    : review.kind === 'logout'
                      ? 'globalTitle'
                      : 'add',
              )}
              onClose={() => {
                if (!busy) {
                  original.current = null;
                  setReview(null);
                }
              }}
            >
              <section>
                <p>
                  <Copy
                    k={
                      review.kind === 'remove'
                        ? 'removeBody'
                        : review.kind === 'setup'
                          ? 'replacement'
                          : review.kind === 'logout'
                            ? 'globalConsequence'
                            : 'addBody'
                    }
                  />
                </p>
                {references(undefined, undefined, review.credential?.credentialId)}
                <Button tone="primary" disabled={blocked(review.kind)} onClick={confirmReview}>
                  <Copy
                    k={
                      review.kind === 'remove' ? 'remove' : review.kind === 'setup' ? 'start' : review.kind === 'logout' ? 'logout' : 'add'
                    }
                  />
                </Button>
              </section>
            </Sheet>
          )}
        </div>
      </AppScope>
    </div>
  );
}

function sheetTitle(name: SecuritySheet['name'], p: ReturnType<typeof securityPanelsCopy.useCopy>['t']): string {
  if (name === 'password') return p('changePassword');
  if (name === 'events') return p('log');
  if (name === 'codes') return p('codesHelp');
  if (name === 'recoveryKeys') return p('keys');
  if (name === 'freeze') return p('wrong');
  return p(name);
}
