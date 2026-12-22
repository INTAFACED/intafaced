import { useRef, useState } from 'react';
import { useEventListener, useMounted } from '../../shared/outside';
import { useLeave } from '../../shared/leave';
import { useFocusStep } from '../../shared/focus-step';
import { z } from 'zod';
import type { ApiClient, ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { ReadingTemplate } from '@intafaced/ui/lit/templates';
import { useAppProduct } from '@intafaced/ui/product';
import { InviteAction } from './InviteAction';
import { InviteDesk, type InviteLink } from './InviteDesk';
import { FailureNote, Waiting } from '../more';
import { useLocation } from '../../app/location';
import { useSession } from '../session';
import { invitationCopy as copy } from './invitation-copy';
import { inviteTimeText } from './invite-time';
import { usePreferences } from '../../shared/preferences';
import { ReferrerChange } from './ReferrerChange';
import { useShareVisit } from '../../shared/share-visit';
import {
  currentReferrerFor,
  finishInvitation,
  invitationKey,
  invitationLock,
  invitationReply,
  isInvitationRefusal,
  readInvitations,
  referralRefusal,
  saveInvitation,
  type CurrentReferrer,
  type InvitationJournal,
  type InvitationRecord,
  type ReferralRefusal,
} from './invitation-guards';
import { callAs } from '../../shared/api';
import {
  IDENTITY_AFFILIATES_MY_REFERRER,
  IDENTITY_AFFILIATES_ATTACH_WINDOW,
  IDENTITY_AFFILIATES_SHARE_HITS,
} from '@intafaced/contracts/identity-affiliates-procedures';
import { Stamp } from '../../shared/Stamp';
import { RefusalReference } from '../../shared/refusal-reference';

type Context = { client: ApiClient; owner: string | null; token: string | null; url: string; generation: number };
type Original = Context & { owner: string; capability: string };
type FailureResult = Extract<ApiResult<unknown>, { ok: false }>;
type Problem = 'storage' | 'locks' | 'another' | 'changed' | 'preflight';
type Receipt = {
  original: Original;
  record: InvitationRecord;
  answer: ApiResult<z.infer<typeof invitationReply>>;
  retained: boolean;
  finalized?: boolean;
};
type CurrentRead = { context: Context } & (
  { status: 'loading' } | { status: 'ready'; data: CurrentReferrer } | { status: 'failed'; failure: FailureResult }
);
const emptyJournal: InvitationJournal = { records: [], failed: false };
const REFUSAL_COPY = {
  'referral.self': 'refusalSelf',
  'referral.already_set': 'refusalAlreadySet',
  'referral.cycle': 'refusalCycle',
  'referral.depth': 'refusalDepth',
  'referral.attach_window_closed': 'refusalWindowClosed',
  'referral.attach_window_unset': 'refusalWindowNotSet',
} as const satisfies Record<ReferralRefusal, string>;
const SHARE_REFUSAL_TITLE: Record<string, 'tagInvalid' | 'tagRevoked' | 'tagUnknown' | 'tagOff' | 'tagBusy'> = {
  'share.tag_invalid': 'tagInvalid',
  'share.revoked': 'tagRevoked',
  'share.unknown': 'tagUnknown',
  'share.profile_gone': 'tagUnknown',
  'share.key_unset': 'tagOff',
  'share.rate_unset': 'tagOff',
  'share.rate_limited': 'tagBusy',
};
const REVIEWABLE = new Set<string>(['referral.attach_window_closed', 'referral.attach_window_unset', 'referral.already_set']);

export function Invitation() {
  useLocation();
  const desk = useAppProduct() === 'desktop';
  const { api, userId, session } = useSession();
  const { t, languageFor } = copy.useCopy();
  const search = new URLSearchParams(location.search);
  const tag = search.get('token') ? null : search.get('tag');
  const visit = useShareVisit(api, tag);
  const capability = search.get('token') ?? (visit.status === 'ready' ? visit.data.token : null);
  const parsed = z.string().guid().safeParse(capability);
  const token = session?.accessToken ?? null,
    url = location.href;
  const version = useRef({ client: api, owner: userId, token, url, generation: 0 });
  if (version.current.client !== api || version.current.owner !== userId || version.current.token !== token || version.current.url !== url)
    version.current = { client: api, owner: userId, token, url, generation: version.current.generation + 1 };
  const context = version.current;
  const current = useRef(context);
  const mounted = useMounted();
  current.current = context;
  const original = useRef<Original | null>(null),
    running = useRef<Original | null>(null);
  const sendAbort = useRef<AbortController | null>(null),
    readAbort = useRef<AbortController | null>(null),
    readSequence = useRef(0);
  const reviewButton = useRef<HTMLDivElement | null>(null),
    reviewHeading = useRef<HTMLHeadingElement | null>(null);
  const outcomeHeading = useRef<HTMLHeadingElement | null>(null);
  const [review, setReview] = useState<Original | null>(null),
    [active, setActive] = useState<Original | null>(null);
  const [pendingRecord, setPendingRecord] = useState<InvitationRecord | null>(null),
    [receipts, setReceipts] = useState<Receipt[]>([]);
  const [problem, setProblem] = useState<Problem | null>(null),
    [preflightFailure, setPreflightFailure] = useState<FailureResult | null>(null);
  const [unknownFailure, setUnknownFailure] = useState<FailureResult | null>(null),
    [read, setRead] = useState<CurrentRead | null>(null);
  const [, invalidateNavigation] = useState(0);
  const [stored, setStored] = useState<{ owner: string | null; value: InvitationJournal }>(() => ({
    owner: userId,
    value: userId ? readInvitations(userId) : emptyJournal,
  }));
  const [privateContext, setPrivateContext] = useState(context);
  const privateVisible = privateContext === context;
  if (!privateVisible) {
    setPrivateContext(context);
    discardPrivate();
  }
  const sameContext = (captured: Context) =>
    mounted.current && current.current === captured && location.href === captured.url && captured.client.canWrite();
  const sameActor = (intent: Original) =>
    mounted.current &&
    current.current.client === intent.client &&
    current.current.owner === intent.owner &&
    current.current.token === intent.token &&
    current.current.generation === intent.generation &&
    location.href === intent.url &&
    intent.client.canWrite();
  const same = (intent: Original) => sameActor(intent) && original.current === intent;
  const journal = stored.owner === userId ? stored.value : userId ? readInvitations(userId) : emptyJournal;
  const visibleReceipts = privateVisible ? receipts.filter((receipt) => sameActor(receipt.original)) : [];
  const busy = Boolean(active && sameActor(active));
  const blocked =
    !userId ||
    busy ||
    !api.canWrite() ||
    journal.failed ||
    journal.records.length > 0 ||
    visibleReceipts.some((receipt) => receipt.retained);
  const visibleReview = privateVisible && review && same(review) ? review : null;
  const unknowns = journal.records.filter((record) => !visibleReceipts.some((receipt) => receipt.record.localRef === record.localRef));
  const visibleRead = privateVisible && read && sameContext(read.context) ? read : null;
  const latestReceipt = visibleReceipts.at(-1);
  const knownTitle = (receipt: Receipt) =>
    !receipt.answer.ok
      ? referralRefusal(receipt.answer.code)
        ? 'referralRefused'
        : 'refused'
      : receipt.answer.data.attributed
        ? 'attributed'
        : 'checked';
  const knownBody = (receipt: Receipt) => {
    if (receipt.answer.ok) return receipt.answer.data.attributed ? 'attributedBody' : 'checkedBody';
    const refusal = referralRefusal(receipt.answer.code);
    return refusal ? REFUSAL_COPY[refusal] : 'refusedBody';
  };

  function discardPrivate() {
    original.current = null;
    sendAbort.current?.abort();
    readAbort.current?.abort();
    readSequence.current++;
    setReview(null);
    setActive(null);
    setPendingRecord(null);
    setReceipts([]);
    setProblem(null);
    setPreflightFailure(null);
    setUnknownFailure(null);
    setRead(null);
    const owner = current.current.owner;
    setStored({ owner, value: owner ? readInvitations(owner) : emptyJournal });
  }
  function departed() {
    const previous = version.current;
    if (previous.url === location.href) return;
    const next = { ...previous, url: location.href, generation: previous.generation + 1 };
    version.current = next;
    current.current = next;
    discardPrivate();
    invalidateNavigation((value) => value + 1);
  }
  useEventListener(window, 'popstate', departed);
  useEventListener(window, 'hashchange', departed);
  useLeave(() => {
    sendAbort.current?.abort();
    readAbort.current?.abort();
  });
  useEventListener<StorageEvent>(window, 'storage', (event) => {
    if (userId && (event.key === invitationKey(userId) || event.key === null)) setStored({ owner: userId, value: readInvitations(userId) });
  });
  useFocusStep([visibleReview], () => (visibleReview ? reviewHeading.current : null));
  useFocusStep([busy, receipts, problem, stored], () =>
    !busy && (visibleReceipts.length || unknowns.length || problem) ? outcomeHeading.current : null,
  );

  function sync(owner: string) {
    if (mounted.current && current.current.owner === owner) setStored({ owner, value: readInvitations(owner) });
  }
  function open() {
    if (!sameContext(context) || !parsed.success || blocked || (running.current && sameActor(running.current))) return;
    const latest = readInvitations(userId!);
    setStored({ owner: userId, value: latest });
    if (latest.failed || latest.records.length) return;
    const intent: Original = { ...current.current, owner: userId!, capability: parsed.data };
    original.current = intent;
    setReview(intent);
    setProblem(null);
    setPreflightFailure(null);
    setUnknownFailure(null);
  }
  function cancel() {
    if (!sameContext(context) || busy) return;
    original.current = null;
    setReview(null);
    requestAnimationFrame(() => {
      if (sameContext(context)) reviewButton.current?.querySelector<HTMLButtonElement>('button')?.focus();
    });
  }
  async function dispatch(intent: Original) {
    if (!same(intent) || (running.current && sameActor(running.current))) return;
    running.current = intent;
    setActive(intent);
    setReview(null);
    setProblem(null);
    setPreflightFailure(null);
    setUnknownFailure(null);
    const controller = new AbortController();
    sendAbort.current = controller;
    try {
      if (!navigator.locks) {
        if (same(intent)) setProblem('locks');
        return;
      }
      await navigator.locks.request(invitationLock(intent.owner), { ifAvailable: true }, async (lock) => {
        if (!same(intent)) return;
        if (!lock) {
          setProblem('another');
          return;
        }
        const latest = readInvitations(intent.owner);
        sync(intent.owner);
        if (latest.failed || latest.records.length) {
          if (latest.failed) setProblem('storage');
          return;
        }
        const fresh = await callAs(intent.client, IDENTITY_AFFILIATES_MY_REFERRER, undefined, currentReferrerFor(intent.owner), {
          signal: controller.signal,
        });
        if (!same(intent)) return;
        if (!fresh.ok) {
          setProblem('preflight');
          setPreflightFailure(fresh);
          return;
        }
        const record: InvitationRecord = {
          owner: intent.owner,
          kind: 'invitation-accept',
          localRef: crypto.randomUUID(),
          createdAt: new Date().toISOString(),
        };
        if (!saveInvitation(record)) {
          sync(intent.owner);
          setProblem('storage');
          return;
        }
        sync(intent.owner);
        setPendingRecord(record);
        if (!same(intent)) {
          finishInvitation(record);
          return;
        }
        const answer = await callAs(intent.client, IDENTITY_AFFILIATES_SHARE_HITS, { token: intent.capability }, invitationReply, {
          signal: controller.signal,
        });
        if (!same(intent)) return;
        if (answer.ok || isInvitationRefusal(answer)) {
          const retained = !finishInvitation(record);
          if (!same(intent)) return;
          setReceipts((previous) => [...previous, { original: intent, record, answer, retained }]);
        } else setUnknownFailure(answer);
        sync(intent.owner);
      });
    } catch {
      if (same(intent)) {
        setProblem('locks');
        sync(intent.owner);
      }
    } finally {
      if (running.current === intent) running.current = null;
      if (same(intent)) {
        setActive(null);
        setPendingRecord(null);
      }
    }
  }
  async function finalize(receipt: Receipt) {
    if (!sameActor(receipt.original) || busy || !receipt.retained || !navigator.locks) {
      if (sameActor(receipt.original) && !navigator.locks) setProblem('locks');
      return;
    }
    await navigator.locks
      .request(invitationLock(receipt.record.owner), { ifAvailable: true }, (lock) => {
        if (!sameActor(receipt.original)) return;
        if (!lock) {
          setProblem('another');
          return;
        }
        const finished = finishInvitation(receipt.record);
        sync(receipt.record.owner);
        if (!sameActor(receipt.original)) return;
        if (finished)
          setReceipts((previous) => previous.map((item) => (item === receipt ? { ...item, retained: false, finalized: true } : item)));
        else setProblem('storage');
      })
      .catch(() => {
        if (sameActor(receipt.original)) setProblem('locks');
      });
  }
  async function readCurrent() {
    const captured = context;
    if (!captured.owner || !sameContext(captured)) return;
    readAbort.current?.abort();
    const controller = new AbortController();
    readAbort.current = controller;
    const sequence = ++readSequence.current;
    setRead({ context: captured, status: 'loading' });
    const answer = await callAs(captured.client, IDENTITY_AFFILIATES_MY_REFERRER, undefined, currentReferrerFor(captured.owner), {
      signal: controller.signal,
    });
    if (!sameContext(captured) || sequence !== readSequence.current) return;
    setRead(
      answer.ok ? { context: captured, status: 'ready', data: answer.data } : { context: captured, status: 'failed', failure: answer },
    );
  }
  function reference(record: InvitationRecord) {
    return (
      <>
        <dl className="lt-kv">
          <div>
            <dt>{t('started')}</dt>
            <dd lang="zxx">
              <time dateTime={record.createdAt}>
                <Stamp at={record.createdAt} />
              </time>
            </dd>
          </div>
          <div>
            <dt>{t('reference')}</dt>
            <dd lang="zxx">{record.localRef}</dd>
          </div>
        </dl>
        <p className="lt-hint">{t('referenceBoundary')}</p>
      </>
    );
  }
  const title = !userId
    ? 'guestTitle'
    : busy
      ? 'pending'
      : unknowns.length
        ? 'unknownTitle'
        : latestReceipt
          ? knownTitle(latestReceipt)
          : 'title';
  const description = !userId
    ? 'guestDescription'
    : busy
      ? 'pendingBody'
      : unknowns.length
        ? 'unknownDescription'
        : latestReceipt
          ? knownBody(latestReceipt)
          : 'description';
  const meta = (
    <div className="lt-stack">
      <p className="lt-hint">{t(!userId ? 'guestEyebrow' : latestReceipt ? 'knownEyebrow' : 'eyebrow')}</p>
      <p>{t('boundary')}</p>
      <a href="/help" className="lt-link lt-link-alone">
        {t('help')} <span className="lt-arrow lt-arrow-out" aria-hidden="true" />
      </a>
    </div>
  );
  const body = (
    <div className="lt-stack lt-wrap">
      {tag && visit.status === 'loading' && (
        <section data-testid="invitation__card" className="lt-stack" aria-busy="true">
          <h2>{t('tagChecking')}</h2>
        </section>
      )}
      {tag && visit.status === 'failed' && (
        <section data-testid="invitation__card" className="lt-stack" role="alert">
          <h2>{t(SHARE_REFUSAL_TITLE[visit.failure.code ?? ''] ?? 'tagRefused')}</h2>
          <p className="lt-hint">{t('tagRefusedBody')}</p>
          {visit.failure.code && <RefusalReference code={visit.failure.code} />}
        </section>
      )}
      {tag && visit.status === 'ready' && (
        <p role="status" data-testid="invitation__share-visit">
          {t(visit.data.counted ? 'tagCounted' : 'tagSeen')}
        </p>
      )}
      {!parsed.success && !tag && (
        <section data-testid="invitation__card" className="lt-stack">
          <h2>{t(capability ? 'invalid' : 'missing')}</h2>
          <p className="lt-hint">{t(capability ? 'invalidBody' : userId ? 'missingSignedInBody' : 'missingBody')}</p>
          <InviteAction tone="primary" testId="invitation__primary" href="/uc/promotion">
            {t('account')} <span className="lt-arrow lt-arrow-out" aria-hidden="true" />
          </InviteAction>
        </section>
      )}
      {parsed.success && !userId && (
        <section data-testid="invitation__card" className="lt-stack">
          <h2>{t('returnTitle')}</h2>
          <p className="lt-hint">{t('returnBody')}</p>
          <div className="lt-actions">
            <InviteAction tone="primary" testId="invitation__primary" href={`/login?invite=${encodeURIComponent(parsed.data)}`}>
              {t('signIn')}
            </InviteAction>
            <InviteAction tone="secondary" href={`/register?invite=${encodeURIComponent(parsed.data)}`}>
              {t('register')}
            </InviteAction>
          </div>
        </section>
      )}
      {parsed.success && userId && !visibleReview && !busy && !unknowns.length && !latestReceipt && (
        <section data-testid="invitation__card" className="lt-stack">
          <h2>{t('before')}</h2>
          <p className="lt-hint">{t('consequence')}</p>
          <div ref={reviewButton}>
            <InviteAction tone="primary" testId="invitation__primary" disabled={blocked} onClick={open}>
              {t('review')}
            </InviteAction>
          </div>
        </section>
      )}
      {visibleReview && (
        <section data-testid="invitation__card" className="lt-stack" aria-labelledby="invitation-review-title">
          <div>
            <p className="lt-hint">{t('reviewEyebrow')}</p>
            <h2 id="invitation-review-title" ref={reviewHeading} tabIndex={-1}>
              {t('before')}
            </h2>
          </div>
          <div data-testid="invitation__owner" className="lt-stack">
            <span className="lt-hint">{t('owner')}</span>
            <span data-testid="invitation__private" className="lt-mono lt-wrap" lang="zxx">
              {visibleReview.owner}
            </span>
            <p className="lt-hint">{t('held')}</p>
          </div>
          <div>
            <p>{t('consequence')}</p>
            <p className="lt-hint">{t('already')}</p>
            <p className="lt-hint">{t('lost')}</p>
          </div>
          <div className="lt-actions">
            <InviteAction tone="primary" testId="invitation__primary" onClick={() => void dispatch(visibleReview)}>
              {t('accept')}
            </InviteAction>
            <InviteAction tone="quiet" onClick={cancel}>
              {t('cancel')}
            </InviteAction>
          </div>
        </section>
      )}
      {busy && !pendingRecord && (
        <section data-testid="invitation__card" className="lt-stack" aria-busy="true">
          <h2>{t('pending')}</h2>
          <p role="status">{t('pendingBody')}</p>
        </section>
      )}
      {unknowns.map((record, index) => {
        const sending = busy && pendingRecord?.localRef === record.localRef;
        return (
          <section
            data-testid="invitation__card"
            className="lt-stack"
            key={record.localRef}
            aria-busy={sending}
            aria-label={t(sending ? 'pending' : 'unknown')}
          >
            <h2 data-testid="invitation__outcome" ref={index === 0 ? outcomeHeading : undefined} tabIndex={-1}>
              {t(sending ? 'pending' : 'unknown')}
            </h2>
            <p role="status">{t(sending ? 'pendingBody' : 'paused')}</p>
            {reference(record)}
            {!sending && (
              <div className="lt-stack">
                <p className="lt-hint">{t('memoryLost')}</p>
                <p className="lt-hint">{t('lookup')}</p>
                <InviteAction tone="secondary" href="/support">
                  {t('support')} <span className="lt-arrow lt-arrow-out" aria-hidden="true" />
                </InviteAction>
              </div>
            )}
          </section>
        );
      })}
      {privateVisible && unknownFailure && unknowns.length > 0 && !busy && (
        <div lang="und">
          <FailureNote result={unknownFailure} />
          {unknownFailure.code && (
            <p lang="zxx">
              HTTP {unknownFailure.status} · <RefusalReference code={unknownFailure.code} />
            </p>
          )}
        </div>
      )}
      {visibleReceipts.map((receipt) => (
        <section data-testid="invitation__card" className="lt-stack" key={receipt.record.localRef} aria-label={t(knownTitle(receipt))}>
          <h2 data-testid="invitation__outcome" ref={unknowns.length === 0 ? outcomeHeading : undefined} tabIndex={-1}>
            {t(knownTitle(receipt))}
          </h2>
          <p role="status">{t(knownBody(receipt))}</p>
          {reference(receipt.record)}
          {!receipt.answer.ok && (
            <div>
              <p lang="und">{receipt.answer.message}</p>
              <p lang="zxx">
                HTTP {receipt.answer.status} · <RefusalReference code={receipt.answer.code} />
              </p>
            </div>
          )}
          {receipt.retained && (
            <div className="lt-stack">
              <h3>{t('retained')}</h3>
              <p role="status" className="lt-hint">
                {t('retainedBody')}
              </p>
              <InviteAction tone="secondary" disabled={busy} onClick={() => void finalize(receipt)}>
                {t('finish')}
              </InviteAction>
              <p className="lt-hint">{t('finishBody')}</p>
              <a href="/support" className="lt-link lt-link-alone">
                {t('support')} <span className="lt-arrow lt-arrow-out" aria-hidden="true" />
              </a>
            </div>
          )}
          {receipt.finalized && <p role="status">{t('finished')}</p>}
          <p className="lt-hint">{t('separate')}</p>
        </section>
      ))}
      {userId && (journal.failed || (privateVisible && problem)) && (
        <section data-testid="invitation__card" className="lt-stack">
          <h2 data-testid="invitation__outcome" ref={outcomeHeading} tabIndex={-1}>
            {t(journal.failed ? 'storage' : problem!)}
          </h2>
          {privateVisible && preflightFailure && (
            <div lang="und">
              <FailureNote result={preflightFailure} />
            </div>
          )}
          <a href="/support" className="lt-link lt-link-alone">
            {t('support')} <span className="lt-arrow lt-arrow-out" aria-hidden="true" />
          </a>
        </section>
      )}
      {userId && !visibleReview && (
        <section data-testid="invitation__current" className="lt-stack" aria-labelledby="invitation-current-title">
          <h2 id="invitation-current-title">{t('current')}</h2>
          <p className="lt-hint">{t('currentBody')}</p>
          <InviteAction
            tone={desk ? 'secondary' : 'primary'}
            disabled={visibleRead?.status === 'loading'}
            onClick={() => void readCurrent()}
          >
            {t('read')}
          </InviteAction>
          {visibleRead?.status === 'loading' && <Waiting label={t('reading')} />}
          {visibleRead?.status === 'failed' && (
            <div lang="und">
              <FailureNote result={visibleRead.failure} retry={() => void readCurrent()} />
            </div>
          )}
          {visibleRead?.status === 'ready' && (
            <div>
              <p role="status">{t(visibleRead.data ? 'currentRecorded' : 'currentNone')}</p>
              {visibleRead.data && (
                <dl className="lt-kv">
                  <div>
                    <dt>{t('referrer')}</dt>
                    <dd lang="zxx" data-testid="invitation__private" className="lt-mono lt-wrap">
                      {visibleRead.data.referrerId}
                    </dd>
                  </div>
                  <div>
                    <dt>{t('attributedAt')}</dt>
                    <dd lang="zxx">
                      <time dateTime={visibleRead.data.attributedAt}>
                        <Stamp at={visibleRead.data.attributedAt} />
                      </time>
                    </dd>
                  </div>
                </dl>
              )}
              <p>{t('readBoundary')}</p>
            </div>
          )}
          {desk ? null : <AttachWindowNote key={userId} />}
          <ReferrerChange
            key={`${userId}:${latestReceipt?.record.localRef ?? ''}`}
            offerToken={
              parsed.success && latestReceipt && !latestReceipt.answer.ok && REVIEWABLE.has(latestReceipt.answer.code ?? '')
                ? parsed.data
                : null
            }
          />
          <a href="/uc/promotion" className="lt-link lt-link-alone">
            {t('account')} <span className="lt-arrow lt-arrow-out" aria-hidden="true" />
          </a>
        </section>
      )}
    </div>
  );
  const link: InviteLink = tag
    ? visit.status === 'loading'
      ? 'checking'
      : visit.status === 'failed'
        ? 'refused'
        : parsed.success
          ? 'valid'
          : 'checking'
    : parsed.success
      ? 'valid'
      : capability
        ? 'invalid'
        : 'none';
  if (desk)
    return (
      <div data-testid="invitation" data-review={visibleReview ? '' : undefined} lang={languageFor('title')}>
        <InviteDesk
          title={t(title)}
          description={t(description)}
          link={link}
          signedIn={Boolean(userId)}
          meta={meta}
          rail={userId ? <AttachWindowNote key={userId} /> : null}
        >
          {body}
        </InviteDesk>
      </div>
    );
  return (
    <div data-testid="invitation" data-review={visibleReview ? '' : undefined} lang={languageFor('title')}>
      <ReadingTemplate title={t(title)} description={t(description)} state={{ kind: 'ready' }} meta={meta} body={body} />
    </div>
  );
}

function AttachWindowNote() {
  const { api } = useSession();
  const { t, requestedLocale } = copy.useCopy();
  const { timeZone } = usePreferences();
  const { resource, reload } = useResource(
    (signal) => api.call(IDENTITY_AFFILIATES_ATTACH_WINDOW, undefined, { signal }),
    'referral-attach-window',
  );
  const when = (value: string) => inviteTimeText(value, requestedLocale, timeZone);
  return (
    <div className="lt-stack" aria-label={t('windowTitle')}>
      <h3>{t('windowTitle')}</h3>
      {resource.status === 'loading' ? (
        <Waiting />
      ) : resource.status === 'failed' ? (
        <div lang="und">
          <FailureNote result={resource.failure} retry={reload} />
        </div>
      ) : (
        <>
          <p role="status" data-window={resource.data.state}>
            {resource.data.state === 'unset'
              ? t('windowUnset')
              : t(resource.data.state === 'open' ? 'windowOpen' : 'windowClosed', { closesAt: when(resource.data.closesAt!) })}
          </p>
          <p className="lt-hint">
            {resource.data.reopenedAt
              ? t('windowReopened', { reopenedAt: when(resource.data.reopenedAt) })
              : t('windowCreated', { createdAt: when(resource.data.accountCreatedAt) })}
          </p>
        </>
      )}
    </div>
  );
}
