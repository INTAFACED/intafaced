import { useRef, useState, type ReactNode } from 'react';
import {
  ChooseField,
  Col,
  Grid,
  Icon,
  Key,
  Lines,
  Mark,
  Note,
  PageHead,
  Panel,
  PFoot,
  PLine,
  Row,
  Rows,
  Sheet,
  Skel,
  StatusWord,
  TextField,
  useAppProduct,
} from '@intafaced/ui/app';
import { VerificationDesk } from './desk/VerificationDesk';
import '@intafaced/ui/app/parts-account.css';
import { AppScope } from '../../shared/app-system';
import { useSession } from '../session';
import { Failure } from './kit-parts';
import { ShortReference } from '../../shared/ShortReference';
import { useResource } from '../../shared/resource';
import { verificationCopy as copy } from './verification-copy';
import { VerificationLadder } from './VerificationLadder';
import { VerificationCases } from './VerificationCases';
import { VerificationCapabilities } from './VerificationCapabilities';
import { VerificationCapabilityRefused, VerificationRestrictions } from './VerificationRestrictions';
import { VerificationAttempts, useVerificationLock } from './VerificationAttempts';
import { VerificationGuided } from './VerificationGuided';
import { VerificationProofOfAddress } from './VerificationProofOfAddress';
import { VerificationSelfie } from './VerificationSelfie';
import { VerificationTradingChecks } from './VerificationTradingChecks';
import { verificationTradingCopy } from './verification-trading-copy';
import { verificationPageCopy } from './verification-page-copy';
import { verificationCapabilitiesCopy } from './verification-capabilities-copy';
import { useVerificationSheet } from './verification-sheet';
import { KYC_PROFILE_STEPS } from '@intafaced/contracts/identity-kyc-profile';
import { KYC_LADDER_LEVELS } from '@intafaced/contracts/identity-kyc-levels';
import {
  finishVerification,
  readVerification,
  requestedTier,
  saveVerification,
  verificationBlocked,
  verificationKey,
  verificationLock,
  verificationReply,
  verificationRefused,
  verificationStatus,
  type RequestedTier,
  type VerificationJournal,
  type VerificationOriginal,
  type VerificationRecord,
  type VerificationStatus,
} from './verification-guards';
import { stamp } from '../../shared/time';
import { usePreferences } from '../../shared/preferences';
import { callAs } from '../../shared/api';
import { IDENTITY_KYC_SUBMIT, IDENTITY_KYC_STATUS, IDENTITY_KYC_TRADING_CHECKS_READ } from '@intafaced/contracts/identity-kyc-procedures';
import { useMounted, useEventListener } from '../../shared/outside';
import { useLifetime } from '../../shared/lifetime';

type Original = { owner: string; actor: string; tier: RequestedTier; country: string; mount: object; path: string };
type Known = {
  original: Original;
  local: VerificationOriginal;
  row?: VerificationRecord;
  refused: boolean;
  retryAfterSeconds?: number;
  capabilityOff?: boolean;
  retained: boolean;
  finalized?: boolean;
};
type Problem = 'storage' | 'locks' | 'another' | 'changed' | 'invalidCountry';
const emptyJournal: VerificationJournal = { records: [], failed: false };

export function Verification() {
  const { api, userId, session, subAccountWaiting } = useSession();
  const product = useAppProduct();
  const actor = userId ? `${userId}:${session?.subAccountId ?? ''}` : null;
  const waiting = subAccountWaiting === true;
  const { t, Copy, requestedLocale, languageFor } = copy.useCopy();
  const { timeZone } = usePreferences();
  const page = verificationPageCopy.useCopy();
  const capabilitiesWords = verificationCapabilitiesCopy.useCopy();
  const [limit, setLimit] = useState(50),
    [tier, setTier] = useState<RequestedTier>('basic'),
    [country, setCountry] = useState('');
  const [review, setReview] = useState<Original | null>(null),
    [active, setActive] = useState<Original | null>(null),
    [known, setKnown] = useState<Known[]>([]);
  const trading = verificationTradingCopy.useCopy();
  const sheets = useVerificationSheet();
  const [requestOpen, setRequestOpen] = [sheets.sheet === 'request', sheets.door('request')],
    [tradingOpen, setTradingOpen] = [sheets.sheet === 'trading', sheets.door('trading')],
    [restrictionsOpen, setRestrictionsOpen] = [sheets.sheet === 'restrictions', sheets.door('restrictions')],
    [poaOpen, setPoaOpen] = [sheets.sheet === 'poa', sheets.door('poa')],
    [guidedSheet, setGuidedSheet] = [sheets.sheet === 'guided', sheets.door('guided')],
    [selfieOpen, setSelfieOpen] = [sheets.sheet === 'selfie', sheets.door('selfie')];
  const { resource: tradingRead, reload: reloadTrading } = useResource(
    (signal) =>
      userId
        ? api.call(IDENTITY_KYC_TRADING_CHECKS_READ, undefined, { signal })
        : Promise.resolve({ ok: true as const, data: { state: 'not_run' as const, country: null, listSet: false } }),
    `verification-trading-row:${userId}`,
  );
  const [problem, setProblem] = useState<Problem | null>(null),
    [selected, setSelected] = useState<VerificationRecord | null>(null);
  const [lockRefusals, setLockRefusals] = useState(0);
  const [stored, setStored] = useState<{ owner: string | null; value: VerificationJournal }>(() => ({
    owner: userId,
    value: userId ? readVerification(userId) : emptyJournal,
  }));
  const mounted = useMounted();
  const mount = useRef({}),
    original = useRef<Original | null>(null),
    running = useRef<Original | null>(null);
  const abort = useRef<AbortController | null>(null),
    form = useRef<HTMLFormElement | null>(null);
  const current = useRef({ api, userId, actor, waiting });
  current.current = { api, userId, actor, waiting };
  const privateContext = useRef({ actor });
  const privateVisible = privateContext.current.actor === actor;
  const clientVersion = useRef({ api, value: 0 });
  if (clientVersion.current.api !== api) clientVersion.current = { api, value: clientVersion.current.value + 1 };
  const { resource, reload } = useResource<VerificationStatus>(
    (signal) =>
      userId
        ? callAs(api, IDENTITY_KYC_STATUS, { limit }, verificationStatus(userId, limit), { signal })
        : Promise.resolve({ ok: true as const, data: { tier: 'none' as const, records: [] } }),
    `verification:${userId}:${clientVersion.current.value}:${limit}`,
  );
  const heldLevel = resource.status === 'ready' ? resource.data.tier : 'none';
  const offeredTiers = KYC_LADDER_LEVELS.slice(KYC_LADDER_LEVELS.indexOf(heldLevel) + 1) as RequestedTier[];
  const chosenTier = offeredTiers.includes(tier) ? tier : (offeredTiers[0] ?? tier);
  const lastCasesKey = useRef<string | null>(null);
  if (resource.status === 'ready') lastCasesKey.current = resource.data.records.map((row) => `${row.id}.${row.status}`).join(',');
  const casesKey = lastCasesKey.current ?? (resource.status === 'failed' ? 'status-unread' : null);
  const attempts = useVerificationLock(userId && casesKey !== null ? `${casesKey}:${lockRefusals}` : null);
  const locked = attempts.locked;
  useLifetime(() => abort.current?.abort(), userId);
  useEventListener<StorageEvent>(window, 'storage', (event) => {
    if (userId && (event.key === verificationKey(userId) || event.key === null))
      setStored({ owner: userId, value: readVerification(userId) });
  });
  const [seenActor, setSeenActor] = useState({ api, userId, actor, waiting });
  if (seenActor.actor !== actor || seenActor.waiting !== waiting || (seenActor.api !== api && !api.canWrite())) {
    setSeenActor({ api, userId, actor, waiting });
    privateContext.current = { actor };
    original.current = null;
    abort.current?.abort();
    setReview(null);
    setActive(null);
    setKnown([]);
    setSelected(null);
    setCountry('');
    setTier('basic');
    setProblem(null);
    if (seenActor.userId !== null && seenActor.userId !== userId) sheets.close();
    setLimit(50);
    setStored({ owner: userId, value: userId ? readVerification(userId) : emptyJournal });
  } else if (seenActor.api !== api) setSeenActor({ api, userId, actor, waiting });
  const sameActor = (intent: Original) =>
    mounted.current &&
    intent.mount === mount.current &&
    current.current.userId === intent.owner &&
    current.current.actor === intent.actor &&
    !current.current.waiting &&
    location.pathname === intent.path &&
    current.current.api.canWrite();
  const same = (intent: Original) => sameActor(intent) && original.current === intent;
  const journal = stored.owner === userId ? stored.value : userId ? readVerification(userId) : emptyJournal;
  const busy = Boolean(active && sameActor(active));
  const blocked = !userId || busy || locked || waiting || !api.canWrite() || verificationBlocked(journal);
  const visibleKnown = known.filter((receipt) => sameActor(receipt.original));
  function sync(owner: string) {
    if (mounted.current && current.current.userId === owner) setStored({ owner, value: readVerification(owner) });
  }
  function open() {
    if (blocked || !userId || !actor || (running.current && sameActor(running.current))) return;
    const latest = readVerification(userId);
    setStored({ owner: userId, value: latest });
    if (verificationBlocked(latest)) {
      if (latest.failed) setProblem('storage');
      return;
    }
    const normalized = country.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(normalized)) {
      setProblem('invalidCountry');
      return;
    }
    const intent: Original = {
      owner: userId,
      actor,
      tier: chosenTier,
      country: normalized,
      mount: mount.current,
      path: location.pathname,
    };
    original.current = intent;
    setReview(intent);
    setRequestOpen(false);
    setProblem(null);
  }
  function close() {
    if (!busy) {
      original.current = null;
      setReview(null);
      setRequestOpen(true);
    }
  }
  async function dispatch(intent: Original) {
    if (!same(intent) || (running.current && sameActor(running.current))) return;
    running.current = intent;
    setActive(intent);
    setReview(null);
    setProblem(null);
    const controller = new AbortController();
    abort.current = controller;
    try {
      if (!navigator.locks) {
        if (same(intent)) setProblem('locks');
        return;
      }
      await navigator.locks.request(verificationLock(intent.owner), { ifAvailable: true }, async (lock) => {
        if (!same(intent)) return;
        if (!lock) {
          setProblem('another');
          return;
        }
        const latest = readVerification(intent.owner);
        sync(intent.owner);
        if (verificationBlocked(latest)) {
          if (latest.failed) setProblem('storage');
          return;
        }
        if (!same(intent)) return;
        const local: VerificationOriginal = {
          owner: intent.owner,
          kind: 'submit',
          requestId: crypto.randomUUID(),
          createdAt: new Date().toISOString(),
        };
        if (!saveVerification(local)) {
          sync(intent.owner);
          if (same(intent)) setProblem('storage');
          return;
        }
        sync(intent.owner);
        if (!same(intent)) return;
        const answer = await callAs(
          current.current.api,
          IDENTITY_KYC_SUBMIT,
          { tier: intent.tier, jurisdiction: intent.country },
          verificationReply(intent.owner, intent.tier),
          { signal: controller.signal },
        );
        if (!same(intent)) return;
        if (answer.ok || verificationRefused(answer)) {
          const retained = !finishVerification(local);
          const lockout = !answer.ok && answer.code === 'kyc.attempts_exhausted';
          setKnown((previous) => [
            ...previous,
            {
              original: intent,
              local,
              ...(answer.ok ? { row: { ...answer.data } } : {}),
              ...(lockout && answer.retryAfterSeconds ? { retryAfterSeconds: answer.retryAfterSeconds } : {}),
              ...(!answer.ok && answer.status === 409 && answer.code === 'kyc.capability_inactive' ? { capabilityOff: true } : {}),
              refused: !answer.ok,
              retained,
            },
          ]);
          if (lockout) setLockRefusals((n) => n + 1);
          reload();
        }
        sync(intent.owner);
      });
    } catch {
      if (same(intent)) setProblem('storage');
    } finally {
      if (running.current === intent) running.current = null;
      if (same(intent)) {
        original.current = null;
        setActive(null);
        setRequestOpen(true);
      }
    }
  }
  async function finalize(receipt: Known) {
    if (!sameActor(receipt.original) || busy || !receipt.retained) return;
    if (!navigator.locks) {
      setProblem('locks');
      return;
    }
    try {
      await navigator.locks.request(verificationLock(receipt.local.owner), { ifAvailable: true }, (lock) => {
        if (!sameActor(receipt.original)) return;
        if (!lock) {
          setProblem('another');
          return;
        }
        if (finishVerification(receipt.local)) {
          setKnown((previous) => previous.map((entry) => (entry === receipt ? { ...entry, retained: false, finalized: true } : entry)));
          setProblem(null);
        } else setProblem('storage');
        sync(receipt.local.owner);
      });
    } catch {
      if (sameActor(receipt.original)) setProblem('storage');
    }
  }
  function time(value: string | null) {
    return value ? (
      <time dateTime={value} lang={requestedLocale}>
        {stamp(value, timeZone)}
      </time>
    ) : (
      <Copy k="noneRecorded" />
    );
  }
  function record(row: VerificationRecord) {
    return (
      <div>
        <h4 className="app-head">
          <Copy k={row.tier} /> · <span lang="zxx">{row.jurisdiction}</span>
        </h4>
        <p className="app-sr" lang="zxx">
          {row.id}
        </p>
        <Lines
          lines={[
            { label: t('status'), value: t(row.status) },
            { label: t('created'), value: time(row.createdAt) },
            { label: t('reviewed'), value: time(row.reviewedAt) },
            { label: t('expiry'), value: time(row.expiresAt) },
          ]}
        />
      </div>
    );
  }
  if (!userId)
    return (
      <AppScope>
        <div data-route="verification" className="app-grid">
          <PageHead title={t('title')} />
          <Col span={12}>
            <Panel>
              <Note
                name={t('signIn')}
                sub={<Copy k="guest" />}
                keys={
                  <Key variant="lime" href="/login?redirect=%2Fverification">
                    <Copy k="signIn" />
                  </Key>
                }
              />
            </Panel>
          </Col>
        </div>
      </AppScope>
    );
  const support = (
    <a className="app-link" href="/support">
      <Copy k="support" />
    </a>
  );
  const originals = privateVisible && (journal.records.length > 0 || visibleKnown.length > 0) && (
    <section className="app-stack app-stack--col" aria-label={t('originals')}>
      {journal.records
        .filter(
          (local) =>
            !visibleKnown.some(
              (receipt) =>
                receipt.local.requestId === local.requestId &&
                receipt.local.owner === local.owner &&
                receipt.local.kind === local.kind &&
                receipt.local.createdAt === local.createdAt,
            ),
        )
        .map((local) => (
          <article key={local.requestId} className="app-pline" role="status">
            <h3 className="app-head">
              <Copy k={busy ? 'sending' : 'unknown'} />
            </h3>
            <p>
              <Copy k="unknownBody" />
            </p>
            <p>
              <Copy k="started" /> {time(local.createdAt)}
            </p>
            <p>
              <Copy k="reference" /> <ShortReference id={local.requestId} />
            </p>
            <p>
              <Copy k="paused" />
            </p>
            <p className="app-label app-t2">
              <Copy k="privacy" />
            </p>
            {support}
          </article>
        ))}
      {visibleKnown.map((receipt) => (
        <article key={receipt.local.requestId} className="app-pline" role="status">
          <h3 className="app-head">
            <Copy k={receipt.refused ? 'refused' : 'known'} />
          </h3>
          <p>
            <Copy k="requested" /> · <Copy k={receipt.original.tier} /> · <span lang="zxx">{receipt.original.country}</span>
          </p>
          {receipt.row ? (
            <>
              <h4 className="app-label">
                <Copy k="returned" />
              </h4>
              {record(receipt.row)}
              <p className="app-label app-t2">
                <Copy k="replyBoundary" />
              </p>
            </>
          ) : receipt.capabilityOff ? (
            <VerificationCapabilityRefused recordsKey={receipt.local.requestId} />
          ) : receipt.retryAfterSeconds ? (
            <p>
              <Copy k="refusedLocked" params={{ seconds: String(receipt.retryAfterSeconds) }} />
            </p>
          ) : (
            <p>
              <Copy k="refusedBody" />
            </p>
          )}
          {receipt.retained && (
            <div className="app-pline" role="group">
              <h4 className="app-head">
                <Copy k="retained" />
              </h4>
              <p>
                <Copy k="retainedBody" />
              </p>
              <p>
                <Copy k="reference" /> <ShortReference id={receipt.local.requestId} />
              </p>
              <Key variant="grey" disabled={busy} onPress={() => void finalize(receipt)}>
                <Copy k="finish" />
              </Key>
              <p className="app-label app-t2">
                <Copy k="finishBody" />
              </p>
            </div>
          )}
          {receipt.finalized && (
            <p>
              <Copy k="finalized" />
            </p>
          )}
        </article>
      ))}
    </section>
  );
  const problemNote = privateVisible && (problem || journal.failed) && (
    <p className="app-pline" role="status">
      <Copy k={problem ?? 'storage'} />
    </p>
  );
  const ready = resource.status === 'ready' ? resource.data : null;
  const pending = ready?.records.find((row) => row.status === 'pending') ?? null;
  const latest = ready?.records[0] ?? null;
  const rejected = !pending && latest?.status === 'rejected';
  const nextLevel = offeredTiers[0];
  const levelState =
    ready === null ? null : pending ? (
      <StatusWord tone="waiting">{page.t('underReview')}</StatusWord>
    ) : ready.tier !== 'none' ? (
      <StatusWord tone="done">{page.t(ready.tradingOnly ? 'verifiedTrading' : 'verified')}</StatusWord>
    ) : rejected ? (
      <StatusWord>{page.t('notApproved')}</StatusWord>
    ) : null;
  const bankLine = !ready
    ? null
    : pending
      ? page.t('waitingLine', { level: t(pending.tier) })
      : rejected
        ? page.t('rejectedLine')
        : ready.tier === 'none'
          ? page.t('noneLine')
          : nextLevel
            ? page.t('heldLine', { level: t(nextLevel) })
            : page.t('topLine');
  const heldNext = Boolean(ready && !pending && !rejected && ready.tier !== 'none' && nextLevel);
  const bankPanel = (line: ReactNode) => (
    <Panel surface="ledger" title={trading.t('bankTitle')} headingId="verification-bank-title" testId="verification__bank">
      <div data-testid="verification__list" aria-label={t('records')}>
        {resource.status === 'loading' ? (
          <Skel rows={1} />
        ) : resource.status === 'failed' ? (
          <>
            <div lang="und">
              <Failure result={resource.failure} retry={reload} />
            </div>
            <PLine>
              <Copy k="readBoundary" />
            </PLine>
          </>
        ) : (
          <div data-testid="verification__tier">
            <div className="app-levelhead">
              <span className="app-label app-t2">{page.t('yourLevel')}</span>
              <div className="app-levelhead__title">
                <span
                  className="app-title"
                  data-testid="verification__level-tag"
                  data-status={resource.data.tier === 'none' ? 'working' : 'filled'}
                >
                  <Copy k={resource.data.tier} />
                </span>
                {levelState}
              </div>
            </div>
            <PLine>{line}</PLine>
          </div>
        )}
      </div>
      {!requestOpen && originals}
      {!requestOpen && problemNote}
      {ready && ready.tier === 'none' && !pending && (
        <PFoot>
          <Key variant="grey" onPress={() => setGuidedSheet(true)}>
            {page.t('startBank')}
          </Key>
        </PFoot>
      )}
    </Panel>
  );
  const bank = bankPanel(bankLine);
  const tradingRow = (
    <li data-testid="verification__trading-row" data-state={tradingRead.status === 'ready' ? tradingRead.data.state : tradingRead.status}>
      <Row
        lead={<Icon name="trade" small />}
        name={page.t('trading')}
        onPress={() => setTradingOpen(true)}
        chevron
        trailing={
          tradingRead.status === 'loading' ? undefined : tradingRead.status === 'failed' ? (
            <span className="app-label app-t2">{page.t('tradingUnread')}</span>
          ) : tradingRead.data.state === 'held' ? (
            <StatusWord tone="waiting">{page.t('tradingWaiting')}</StatusWord>
          ) : tradingRead.data.state === 'cleared' || heldLevel !== 'none' ? (
            <StatusWord tone="done">{page.t('tradingActive')}</StatusWord>
          ) : (
            <span className="app-label app-t2">{page.t('tradingNotRun')}</span>
          )
        }
      />
    </li>
  );
  const restrictionsRow = (
    <li>
      <Row
        lead={<Icon name="lock" small />}
        name={page.t('restrictions')}
        sub={page.t('restrictionsSub')}
        onPress={() => setRestrictionsOpen(true)}
        chevron
      />
    </li>
  );
  const documents = (
    <Panel surface="ledger" title={page.t('documents')} headingId="verification-documents-title">
      <Rows>
        <li>
          <Row lead={<Icon name="people" small />} name={page.t('whoSees')} sub={page.t('whoSeesSub')} />
        </li>
        <li>
          <Row
            lead={<Icon name="book" small />}
            name={page.t('whatKept')}
            sub={page.t('whatKeptSub')}
            onPress={() => setRequestOpen(true)}
            chevron
          />
        </li>
        <li>
          <Row
            lead={<Icon name="mail" small />}
            name={page.t('proofOfAddress')}
            sub={page.t('proofOfAddressSub')}
            onPress={() => setPoaOpen(true)}
            chevron
          />
        </li>
        <li>
          <Row lead={<Icon name="help" small />} name={page.t('wrong')} sub={page.t('wrongSub')} href="/support" chevron />
        </li>
      </Rows>
    </Panel>
  );
  const selfieRow = (
    <li>
      <Row
        lead={<Mark n={KYC_PROFILE_STEPS.length + 1} />}
        name={page.t('selfie')}
        sub={page.t('selfieSub')}
        onPress={() => setSelfieOpen(true)}
        chevron
      />
    </li>
  );
  const records = ready && (
    <section data-testid="verification__records" aria-label={t('records')}>
      <PFoot bare>
        <Key variant="grey" onPress={reload}>
          <Copy k="refresh" />
        </Key>
        <span className="app-label app-t2">
          <Copy k="window" params={{ limit }} />
        </span>
      </PFoot>
      {ready.records.length ? (
        <Rows>
          {ready.records.map((row) => (
            <li key={row.id}>
              <Row
                name={
                  <>
                    <Copy k={row.tier} /> · <span lang="zxx">{row.jurisdiction}</span>
                  </>
                }
                sub={time(row.createdAt)}
                trailing={
                  <StatusWord tone={row.status === 'approved' ? 'done' : row.status === 'pending' ? 'waiting' : 'plain'}>
                    {t(row.status)}
                  </StatusWord>
                }
                onPress={() => setSelected({ ...row })}
                label={t('inspectId', { id: row.id })}
                chevron
              />
            </li>
          ))}
        </Rows>
      ) : (
        <Note name={t('empty')} sub={<Copy k="emptyBody" />} />
      )}
      {limit < 200 && ready.records.length === limit && (
        <Key variant="quiet" onPress={() => setLimit((value) => Math.min(200, value + 50))}>
          <Copy k="expand" params={{ limit: limit + 50 }} />
        </Key>
      )}
      {limit === 200 && (
        <PLine>
          <Copy k="maximum" />
        </PLine>
      )}
      {privateVisible && selected && (
        <section className="app-pline" aria-label={t('selected')}>
          <h3 className="app-head">
            <Copy k="selected" />
          </h3>
          {!ready.records.some((row) => row.id === selected.id) && (
            <p>
              <Copy k="selectionMissing" />
            </p>
          )}
          {record(selected)}
          <p className="app-label app-t2">
            <Copy k="recordBoundary" />
          </p>
        </section>
      )}
    </section>
  );
  const requestSheet = requestOpen && (
    <Sheet title={t('records')} onClose={() => setRequestOpen(false)} test={false}>
      <section data-testid="verification__request" aria-label={t('requestTitle')}>
        <PLine>
          <Copy k="requestBody" />
        </PLine>
        {casesKey !== null && <VerificationAttempts attempts={attempts} />}
        {offeredTiers.length > 0 ? (
          <form
            ref={form}
            className="app-stack app-stack--col"
            onSubmit={(event) => {
              event.preventDefault();
              open();
            }}
          >
            <ChooseField
              label={t('tier')}
              name={t('tier')}
              chevron={product === 'desktop'}
              value={privateVisible ? chosenTier : (offeredTiers[0] ?? 'basic')}
              disabled={blocked}
              onChange={(value) => {
                const parsed = requestedTier.safeParse(value);
                if (parsed.success) setTier(parsed.data);
              }}
              options={offeredTiers.map((level) => ({ value: level, label: t(level) }))}
            />
            <TextField
              label={t('country')}
              name={t('country')}
              formName="kyc-country"
              required
              minLength={2}
              maxLength={2}
              pattern="[a-zA-Z]{2}"
              value={privateVisible ? country : ''}
              disabled={blocked}
              onChange={(event) => setCountry(event.target.value)}
              hint={t('countryHint')}
            />
            <Key variant="lime" type="submit" disabled={blocked}>
              <Copy k="review" />
            </Key>
          </form>
        ) : (
          <PLine>
            <Copy k="topLevel" />
          </PLine>
        )}
        {originals}
        {problemNote}
        <PLine>
          <Copy k="documentBoundary" />{' '}
          <a data-testid="text-link" className="app-link" href="/support">
            <Copy k="help" />
          </a>
        </PLine>
      </section>
      {casesKey !== null && (
        <VerificationCases
          recordsKey={casesKey}
          offered={offeredTiers}
          resubmitDisabled={blocked}
          onResubmit={(level) => {
            const parsed = requestedTier.safeParse(level);
            if (!parsed.success) return;
            setTier(parsed.data);
            setRequestOpen(true);
          }}
        />
      )}
      {records}
    </Sheet>
  );
  const capabilities =
    casesKey === null ? (
      <Panel title={capabilitiesWords.t('title')} headingId="verification-capabilities-title">
        <Skel rows={3} />
      </Panel>
    ) : (
      <VerificationCapabilities recordsKey={casesKey} lead={tradingRow} tail={restrictionsRow} />
    );
  const verify = (level: string) => {
    const parsed = requestedTier.safeParse(level);
    if (!parsed.success) return;
    setTier(parsed.data);
    setRequestOpen(true);
  };
  const guided = (
    <VerificationGuided
      tier={chosenTier}
      disabled={blocked || offeredTiers.length === 0}
      onSent={reload}
      sheet={guidedSheet}
      onSheet={setGuidedSheet}
      selfie={selfieRow}
      forLevel={product === 'desktop' && heldLevel !== 'none' && offeredTiers.length > 0 ? t(chosenTier) : undefined}
    />
  );
  const sheetsShown = (
    <>
      {requestSheet}
      {tradingOpen && (
        <Sheet title={page.t('trading')} onClose={() => setTradingOpen(false)} test={false}>
          <VerificationTradingChecks
            disabled={!userId || !api.canWrite()}
            onDone={() => {
              reload();
              reloadTrading();
            }}
            levelHeld={resource.status === 'loading' ? null : heldLevel !== 'none'}
          />
        </Sheet>
      )}
      {restrictionsOpen && casesKey !== null && (
        <Sheet title={page.t('restrictions')} onClose={() => setRestrictionsOpen(false)} test={false}>
          <VerificationRestrictions recordsKey={casesKey} />
        </Sheet>
      )}
      {poaOpen && casesKey !== null && (
        <Sheet title={page.t('proofOfAddress')} onClose={() => setPoaOpen(false)} test={false}>
          <VerificationProofOfAddress recordsKey={casesKey} disabled={!userId || !api.canWrite()} inSheet />
        </Sheet>
      )}
      {selfieOpen && casesKey !== null && (
        <Sheet title={page.t('selfie')} onClose={() => setSelfieOpen(false)} test={false}>
          <VerificationSelfie recordsKey={casesKey} disabled={!userId || !api.canWrite()} inSheet />
        </Sheet>
      )}
      {privateVisible && review && same(review) && (
        <Sheet
          title={t('reviewTitle')}
          onClose={close}
          test={false}
          foot={
            <>
              <Key variant="lime" disabled={busy} onPress={() => void dispatch(review)}>
                <Copy k="submit" />
              </Key>
              <Key variant="grey" disabled={busy} onPress={close}>
                <Copy k="cancel" />
              </Key>
            </>
          }
        >
          <PLine>
            <Copy k="owner" /> <ShortReference id={review.owner} />
          </PLine>
          <h3 className="app-head">
            <Copy k={review.tier} /> · <span lang="zxx">{review.country}</span>
          </h3>
          <PLine>
            <Copy k="consequence" />
          </PLine>
          <PLine>
            <Copy k="permissionBoundary" />
          </PLine>
        </Sheet>
      )}
    </>
  );
  if (product === 'desktop')
    return (
      <div data-testid="verification" lang={languageFor('title')}>
        <AppScope label={t('title')}>
          <VerificationDesk
            status={{ resource, reload }}
            offered={offeredTiers}
            verifyDisabled={!userId}
            onVerify={verify}
            onRequests={() => setRequestOpen(true)}
            title={t('title')}
            words={page.t('line')}
            aside={page.t('aside')}
            bank={(line) => (heldNext && line ? bankPanel(line) : bank)}
            capabilities={capabilities}
            documents={documents}
            guided={guided}
          />
          {sheetsShown}
        </AppScope>
      </div>
    );
  return (
    <div data-testid="verification" lang={languageFor('title')}>
      <AppScope label={t('title')}>
        <div className="app-verify">
          <Grid>
            <PageHead title={t('title')} words={page.t('line')} aside={page.t('aside')} />
            <Col span={5} stack="col">
              {bank}
              {capabilities}
              {documents}
            </Col>
            <Col span={7} stack="col">
              <VerificationLadder
                statusTier={ready ? ready.tier : null}
                offered={offeredTiers}
                verifyDisabled={!userId}
                onVerify={verify}
              />
              {guided}
            </Col>
          </Grid>
        </div>
        {sheetsShown}
      </AppScope>
    </div>
  );
}
