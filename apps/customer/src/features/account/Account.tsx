import { useCallback, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Col,
  Fail,
  Fields,
  Grid,
  Key,
  Note,
  OnlyOn,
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
} from '@intafaced/ui/app';
import { AppScope } from '../../shared/app-system';
import { useFailureWords } from '../../shared/failure-words';
import { holdInView } from '../../shared/hold-in-view';
import { useFocusTrap } from '../../shared/focus-trap';
import { useSession } from '../session';
import { ShortReference } from '../../shared/ShortReference';
import type { ApiClient, ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { subaccountCopy as copy } from './subaccount-copy';
import { SubaccountDelete } from './SubaccountDelete';
import { SubaccountFeatures } from './SubaccountFeatures';
import { SubaccountUse } from './SubaccountUse';
import {
  KIND_KEYS,
  createRefusalKey,
  finishSubaccount,
  isCreateRefusal,
  readSubaccounts,
  saveSubaccount,
  subaccountBlocked,
  subaccountKey,
  subaccountLock,
  subaccountsIn,
  type SubaccountJournal,
  type SubaccountKind,
  type SubaccountRecord,
} from './subaccount-guards';
import { RankPerks } from './RankPerks';
import { Membership } from './Membership';
import { VerifyEmail } from './VerifyEmail';
import { AccountStatus } from './AccountStatus';
import { EligibilityStatement } from '../money';
import { accountScreenCopy } from './screen/copy';
import {
  AppPanel,
  HelpPanel,
  LevelPanel,
  LinkRows,
  LogPanel,
  ProfilePanel,
  SecurityPanel,
  SettingsPanel,
  SignedInPanel,
  SignOut,
  ToolsPanel,
  useHub,
} from './screen/hub';
import { useReturnLocation } from '../../app/location';
import { useIdentity } from '../pay';
import { featureById } from '../../app/feature-registry';
import { stamp } from '../../shared/time';
import { usePreferences } from '../../shared/preferences';
import { IDENTITY_SUB_ACCOUNTS_CREATE, IDENTITY_SUB_ACCOUNTS_LIST } from '@intafaced/contracts/identity-sub-accounts-procedures';
import { callAs } from '../../shared/api';
import { useMounted, useEventListener } from '../../shared/outside';
import { useLifetime } from '../../shared/lifetime';

type Original = {
  owner: string;
  client: ApiClient;
  kind: SubaccountKind;
  label: string;
  purpose?: string;
  limit: number;
};
type Problem = 'storage' | 'locks' | 'another' | 'changed' | 'preflight' | 'invalidLabel';
type Receipt = {
  original: Original;
  record: SubaccountRecord;
  result: 'created' | 'refused';
  answer: ApiResult<unknown>;
  id?: string;
  retained: boolean;
  finalized?: boolean;
};
const emptyJournal: SubaccountJournal = { records: [], failed: false };

function RefusalSentence({ receipt }: { receipt: Receipt }) {
  const { t } = copy.useCopy();
  const key = createRefusalKey(receipt.answer);
  if (key) return <p>{t(key)}</p>;
  return receipt.answer.ok ? null : <p lang="und">{receipt.answer.message}</p>;
}

function ListFail({ failure, retry }: { failure: Extract<ApiResult<unknown>, { ok: false }>; retry: () => void }) {
  const { t } = accountScreenCopy.useCopy();
  const words = useFailureWords(failure, true);
  return (
    <Fail
      name={
        <span role="heading" aria-level={3}>
          {words.title}
        </span>
      }
      sub={words.body}
      action={
        words.retry ? (
          <Key variant="quiet" onClick={retry}>
            {t('Try again')}
          </Key>
        ) : undefined
      }
    />
  );
}

function ReviewPane({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const pane = useRef<HTMLDivElement | null>(null);
  useFocusTrap(pane, true, onClose, '[role="dialog"] button');
  return (
    <div ref={pane} tabIndex={-1}>
      {children}
    </div>
  );
}

function CopyButton({ value, label }: { value: string; label?: string }) {
  const { t } = accountScreenCopy.useCopy();
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  async function copyValue() {
    try {
      await navigator.clipboard.writeText(value);
      setState('done');
    } catch {
      setState('failed');
    }
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), 2000);
  }
  return (
    <>
      <Key variant="line" aria-label={label ?? t('Copy account ID')} onClick={() => void copyValue()}>
        {state === 'done' ? t('Copied') : t('Copy')}
      </Key>
      <span className="lt-sr" role="status">
        {state === 'done' ? t('Copied') : state === 'failed' ? t('Copy failed') : ''}
      </span>
    </>
  );
}

const DETAIL_PARTS = new Set(['account-id', 'account-status', 'rank-perks', 'membership', 'subaccounts', 'subaccount-list-heading']);

export function Account() {
  const location = useReturnLocation();
  const [address = '', hash = ''] = location.split('#');
  const at = new URLSearchParams(address.split('?')[1] ?? '').get('at');
  return at === 'details' || DETAIL_PARTS.has(hash) ? <AccountDetails part={hash} /> : <AccountHub />;
}

function AccountHub() {
  const hub = useHub();
  const { t, languageFor } = accountScreenCopy.useCopy();
  return (
    <div lang={languageFor('Account')}>
      <AppScope>
        <Grid>
          <PageHead title={t('Account')} words={t('Account words')} />
          <Col span={4} stack="col">
            <ProfilePanel hub={hub} />
            <OnlyOn on="laptop">
              <LevelPanel hub={hub} />
            </OnlyOn>
            <OnlyOn on="laptop">
              <SettingsPanel />
            </OnlyOn>
            <OnlyOn on="laptop">
              <HelpPanel hub={hub} />
            </OnlyOn>
          </Col>
          <Col span={4} stack="col">
            <SecurityPanel hub={hub} />
            <OnlyOn on="laptop">
              <LogPanel hub={hub} />
            </OnlyOn>
          </Col>
          <Col span={4} stack="col">
            <ToolsPanel hub={hub} />
            <OnlyOn on="laptop">
              <SignedInPanel hub={hub} />
            </OnlyOn>
          </Col>
          <Col span={12} on="phone">
            <AppPanel hub={hub} />
          </Col>
          <Col span={12} on="phone">
            <SignOut />
          </Col>
        </Grid>
      </AppScope>
    </div>
  );
}

function AccountDetails({ part }: { part: string }) {
  const { api, userId } = useSession();
  const { t, Copy, languageFor, requestedLocale } = copy.useCopy();
  const identity = useIdentity(api, userId);
  const { t: ts } = accountScreenCopy.useCopy();
  const showPart = useCallback(
    (details: HTMLElement | null) => {
      const shown = part ? details?.querySelector(`#${CSS.escape(part)}`) : null;
      return shown ? holdInView(shown, { behavior: 'instant' }) : undefined;
    },
    [part],
  );
  const { timeZone } = usePreferences();
  const showSubaccounts = featureById('strategy-subaccounts')?.status !== 'hidden';
  const [limit, setLimit] = useState(50),
    [label, setLabel] = useState(''),
    [purpose, setPurpose] = useState('');
  const [review, setReview] = useState<Original | null>(null),
    [active, setActive] = useState<Original | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [preflightFailure, setPreflightFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [intents, setIntents] = useState<Record<string, Original>>({});
  const [stored, setStored] = useState<{ owner: string | null; value: SubaccountJournal }>(() => ({
    owner: userId,
    value: userId ? readSubaccounts(userId) : emptyJournal,
  }));
  const mounted = useMounted();
  const original = useRef<Original | null>(null),
    running = useRef<Original | null>(null);
  const abort = useRef<AbortController | null>(null),
    form = useRef<HTMLFormElement | null>(null);
  const current = useRef({ api, userId });
  const privateContext = useRef({ api, userId });
  const privateVisible = privateContext.current.api === api && privateContext.current.userId === userId;
  current.current = { api, userId };
  const clientVersion = useRef({ api, value: 0 });
  if (clientVersion.current.api !== api) clientVersion.current = { api, value: clientVersion.current.value + 1 };
  const { resource, reload } = useResource(
    (signal) =>
      userId
        ? callAs(api, IDENTITY_SUB_ACCOUNTS_LIST, { limit }, subaccountsIn(limit), { signal })
        : Promise.resolve({ ok: true as const, data: [] }),
    `account-subaccounts:${userId}:${clientVersion.current.value}:${limit}`,
  );
  useLifetime(() => abort.current?.abort(), userId);
  useEventListener<StorageEvent>(window, 'storage', (event) => {
    if (userId && (event.key === subaccountKey(userId) || event.key === null)) setStored({ owner: userId, value: readSubaccounts(userId) });
  });
  const [seenActor, setSeenActor] = useState({ api, userId });
  if (seenActor.api !== api || seenActor.userId !== userId) {
    setSeenActor({ api, userId });
    privateContext.current = { api, userId };
    original.current = null;
    abort.current?.abort();
    setReview(null);
    setActive(null);
    setLabel('');
    setPurpose('');
    setReceipts([]);
    setIntents({});
    setProblem(null);
    setPreflightFailure(null);
    setStored({ owner: userId, value: userId ? readSubaccounts(userId) : emptyJournal });
  }
  const sameActor = (intent: Original) =>
    mounted.current && current.current.userId === intent.owner && current.current.api === intent.client && intent.client.canWrite();
  const same = (intent: Original) => sameActor(intent) && original.current === intent;
  const journal = stored.owner === userId ? stored.value : userId ? readSubaccounts(userId) : emptyJournal;
  const busy = Boolean(active && sameActor(active));
  const blocked = (kind: SubaccountKind) => !userId || busy || !api.canWrite() || subaccountBlocked(journal, kind);
  const visibleReceipts = receipts.filter((receipt) => sameActor(receipt.original));
  function sync(owner: string) {
    if (mounted.current && current.current.userId === owner) setStored({ owner, value: readSubaccounts(owner) });
  }
  function open(kind: SubaccountKind) {
    if (!userId || blocked(kind) || (running.current && sameActor(running.current))) return;
    const latest = readSubaccounts(userId);
    setStored({ owner: userId, value: latest });
    if (subaccountBlocked(latest, kind)) return;
    const normalizedLabel = label.trim(),
      normalizedPurpose = purpose.trim();
    if (!normalizedLabel || normalizedLabel.length > 64) {
      setProblem('invalidLabel');
      return;
    }
    const intent: Original = {
      owner: userId,
      client: api,
      kind,
      label: normalizedLabel,
      ...(normalizedPurpose ? { purpose: normalizedPurpose } : {}),
      limit,
    };
    original.current = intent;
    setReview(intent);
    setProblem(null);
    setPreflightFailure(null);
  }
  function close() {
    if (!busy) {
      original.current = null;
      setReview(null);
    }
  }
  function jump() {
    if (blocked('create')) return;
    const input = form.current?.querySelector<HTMLInputElement>('input');
    input?.focus({ preventScroll: true });
    input?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }
  async function dispatch(intent: Original) {
    if (!same(intent) || (running.current && sameActor(running.current))) return;
    running.current = intent;
    setActive(intent);
    setReview(null);
    setProblem(null);
    setPreflightFailure(null);
    const controller = new AbortController();
    abort.current = controller;
    try {
      if (!navigator.locks) {
        if (same(intent)) setProblem('locks');
        return;
      }
      await navigator.locks.request(subaccountLock(intent.owner), { ifAvailable: true }, async (lock) => {
        if (!same(intent)) return;
        if (!lock) {
          setProblem('another');
          return;
        }
        const latest = readSubaccounts(intent.owner);
        sync(intent.owner);
        if (subaccountBlocked(latest, intent.kind)) {
          if (latest.failed) setProblem('storage');
          return;
        }
        const fresh = await callAs(intent.client, IDENTITY_SUB_ACCOUNTS_LIST, { limit: intent.limit }, subaccountsIn(intent.limit), {
          signal: controller.signal,
        });
        if (!same(intent)) return;
        if (!fresh.ok) {
          setProblem('preflight');
          setPreflightFailure(fresh);
          return;
        }
        if (!same(intent)) return;
        const record: SubaccountRecord = {
          owner: intent.owner,
          kind: intent.kind,
          requestId: crypto.randomUUID(),
          createdAt: new Date().toISOString(),
        };
        if (!saveSubaccount(record)) {
          sync(intent.owner);
          setProblem('storage');
          return;
        }
        sync(intent.owner);
        setIntents((previous) => ({ ...previous, [record.requestId]: intent }));
        if (!same(intent)) return;
        const answer = await intent.client.call(
          IDENTITY_SUB_ACCOUNTS_CREATE,
          { label: intent.label, ...(intent.purpose ? { purpose: intent.purpose } : {}) },
          { signal: controller.signal },
        );
        if (!same(intent)) return;
        const known = answer.ok || isCreateRefusal(answer);
        if (known) {
          const retained = !finishSubaccount(record);
          const createdId = answer.ok ? answer.data.id : undefined;
          const result: Receipt['result'] = answer.ok ? 'created' : 'refused';
          setReceipts((previous) => [
            ...previous,
            { original: intent, record, answer, result, retained, ...(createdId ? { id: createdId } : {}) },
          ]);
          if (answer.ok) {
            setLabel('');
            setPurpose('');
            reload();
          }
        }
        sync(intent.owner);
      });
    } catch {
      if (same(intent)) {
        setProblem('storage');
        sync(intent.owner);
      }
    } finally {
      if (running.current === intent) running.current = null;
      if (sameActor(intent)) setActive(null);
    }
  }
  async function finalize(receipt: Receipt) {
    if (!sameActor(receipt.original) || busy || !receipt.retained || !navigator.locks) return;
    try {
      await navigator.locks.request(subaccountLock(receipt.record.owner), { ifAvailable: true }, (lock) => {
        if (!sameActor(receipt.original)) return;
        if (!lock) {
          setProblem('another');
          return;
        }
        if (!finishSubaccount(receipt.record)) {
          setProblem('storage');
          sync(receipt.record.owner);
          return;
        }
        sync(receipt.record.owner);
        setReceipts((previous) => previous.map((item) => (item === receipt ? { ...item, retained: false, finalized: true } : item)));
        setProblem(null);
      });
    } catch {
      if (sameActor(receipt.original)) setProblem('storage');
    }
  }
  function reviewCreate(event: FormEvent) {
    event.preventDefault();
    open('create');
  }
  const unknowns = journal.records.filter((record) => !visibleReceipts.some((receipt) => receipt.record.requestId === record.requestId));
  const visibleReview = review && same(review) ? review : null;
  const refs = (
    <>
      {identity.status === 'handles' && (
        <section aria-label={t('handle')}>
          <Row
            name={t('handle')}
            sub={
              <span data-testid="subaccounts__ref" className="app-mono" lang="zxx">
                @{identity.handle}
              </span>
            }
            trailing={<CopyButton value={`@${identity.handle}`} label={t('copyHandle')} />}
          />
        </section>
      )}
      <section id="account-id" aria-label={t('owner')}>
        <Row
          name={t('owner')}
          sub={
            <span data-testid="subaccounts__ref" className="app-mono" lang="zxx">
              {userId}
            </span>
          }
          trailing={userId ? <CopyButton value={userId} label={t('copyId')} /> : undefined}
        />
      </section>
      <PLine ruled>{t('explain')}</PLine>
    </>
  );
  return (
    <div ref={showPart} lang={languageFor('title')}>
      <AppScope>
        <Grid>
          <PageHead title={ts('Account details')} words={ts('Details words')} aside={<a href="/uc/account">{ts('Back to Account')}</a>} />
          <Col span={12} on="phone">
            <a className="app-door" href="/uc/account">
              {ts('Back to Account')}
            </a>
          </Col>
          <Col span={showSubaccounts ? 8 : 12} stack="col">
            <Panel label={ts('Your profile')}>
              <div className="app-older">
                <VerifyEmail />
              </div>
              {refs}
            </Panel>
            <Panel title={ts('More settings')} label={ts('More settings')}>
              <nav data-testid="acct-nav" aria-label={ts('More settings')}>
                <LinkRows
                  links={[
                    { href: '/verification', icon: 'check', name: ts('Verification') },
                    { href: '/uc/trading-permissions', icon: 'trade', name: ts('Trading permissions') },
                  ]}
                />
              </nav>
            </Panel>
            {[AccountStatus, RankPerks, Membership, EligibilityStatement].map((Part, i) => (
              <section key={i} className="app-panel app-older">
                <Part />
              </section>
            ))}
          </Col>
          {showSubaccounts && (
            <Col span={4} stack="col">
              <div id="subaccounts" data-testid="subaccounts__list">
                <Panel
                  label={t('list')}
                  title={<span id="subaccount-list-heading">{t('list')}</span>}
                  action={
                    <>
                      <Key variant="quiet" disabled={blocked('create')} onClick={jump}>
                        {t('new')}
                      </Key>
                      <Key variant="quiet" onClick={reload}>
                        {t('refresh')}
                      </Key>
                    </>
                  }
                >
                  <PLine>
                    <Copy k="boundary" /> <Copy k="window" params={{ limit }} />
                  </PLine>
                  {resource.status === 'loading' ? (
                    <Skel rows={2} />
                  ) : resource.status === 'failed' ? (
                    <div lang="und">
                      <ListFail failure={resource.failure} retry={reload} />
                    </div>
                  ) : resource.data.length === 0 ? (
                    <Note center tight name={t('empty')} sub={t('emptyBody')} />
                  ) : (
                    <>
                      <Rows label={t('list')}>
                        {resource.data.map((row) => (
                          <li data-testid="subaccounts__row" key={row.id}>
                            <Row
                              name={<strong lang="und">{row.label}</strong>}
                              sub={
                                <>
                                  <span data-testid="subaccounts__ref" className="app-mono">
                                    {t(KIND_KEYS[row.kind] as 'kindStandard')}
                                    {row.frozen ? ` · ${t('frozen')}` : ''}
                                  </span>{' '}
                                  <span data-testid="subaccounts__ref" className="app-mono" lang="zxx">
                                    <ShortReference id={row.id} />
                                  </span>
                                </>
                              }
                              trailing={
                                <StatusWord tone={row.revoked ? 'plain' : 'done'}>
                                  <span data-state={row.revoked ? 'revoked' : 'active'}>{t(row.revoked ? 'revoked' : 'active')}</span>
                                </StatusWord>
                              }
                            />
                            {row.nickname !== null && (
                              <PLine>
                                <span data-testid="subaccounts__ref" className="app-mono" lang="und">
                                  {t('nickname', { name: row.nickname })}
                                </span>
                              </PLine>
                            )}
                            {row.purpose !== null && (
                              <PLine>
                                <span lang="und">{row.purpose}</span>
                              </PLine>
                            )}
                            <PLine>
                              <time data-testid="subaccounts__ref" className="app-mono" dateTime={row.createdAt} lang={requestedLocale}>
                                {t('created', { time: stamp(row.createdAt, timeZone) })}
                              </time>
                            </PLine>
                            {row.revoked && <PLine>{t('noAction')}</PLine>}
                            {!row.revoked && !row.frozen && <SubaccountUse subAccountId={row.id} />}
                            {!row.revoked && <SubaccountFeatures subAccountId={row.id} />}
                            {!row.revoked && <SubaccountDelete subAccountId={row.id} onDeleted={reload} />}
                          </li>
                        ))}
                      </Rows>
                      {resource.data.length === limit && (
                        <PFoot>
                          {limit < 200 ? (
                            <Key variant="quiet" onClick={() => setLimit(200)}>
                              {t('expand')}
                            </Key>
                          ) : (
                            <span className="app-label app-t2">{t('maximum')}</span>
                          )}
                        </PFoot>
                      )}
                    </>
                  )}
                </Panel>
              </div>
              <div data-testid="subaccounts__create">
                <Panel label={t('createTitle')} title={<span id="subaccount-create-heading">{t('createTitle')}</span>}>
                  <PLine>{t('createBody')}</PLine>
                  <form ref={form} onSubmit={reviewCreate}>
                    <div className="app-older">
                      <Fields>
                        <TextField
                          label={t('label')}
                          name={t('label')}
                          required
                          maxLength={64}
                          value={privateVisible ? label : ''}
                          lang="und"
                          autoComplete="off"
                          onChange={(event) => setLabel(event.target.value)}
                        />
                        <TextField
                          label={t('purpose')}
                          name={t('purpose')}
                          maxLength={200}
                          value={privateVisible ? purpose : ''}
                          lang="und"
                          autoComplete="off"
                          onChange={(event) => setPurpose(event.target.value)}
                        />
                      </Fields>
                    </div>
                    <PFoot col>
                      <Key variant="grey" type="submit" disabled={blocked('create')}>
                        {t('reviewCreate')}
                      </Key>
                      <span className="app-label app-t2">{t('reviewHint')}</span>
                    </PFoot>
                  </form>
                </Panel>
              </div>
              {(problem || journal.failed) && (
                <p role="status" className="app-label app-t2">
                  {t(problem ?? 'storage')}
                </p>
              )}
              {preflightFailure && (
                <div lang="und">
                  <ListFail failure={preflightFailure} retry={reload} />
                </div>
              )}
              <p data-testid="subaccounts__announcement" className="app-label app-t2" role="status" aria-live="polite" aria-atomic="true">
                {busy
                  ? t('sending')
                  : visibleReceipts.length
                    ? t(
                        visibleReceipts.at(-1)!.finalized
                          ? 'finalized'
                          : visibleReceipts.at(-1)!.retained
                            ? 'retained'
                            : visibleReceipts.at(-1)!.result === 'created'
                              ? 'createdReceipt'
                              : 'refusedBody',
                      )
                    : unknowns.length
                      ? t('unknownCreate')
                      : ''}
              </p>
              {(unknowns.length > 0 || visibleReceipts.length > 0) && (
                <Panel label={t('originalRequests')} title={t('originalRequests')}>
                  {unknowns.map((record) => {
                    const intent = intents[record.requestId],
                      ownIntent = intent && sameActor(intent) ? intent : null;
                    const sending = busy && ownIntent === active;
                    return (
                      <article data-testid="subaccounts__request" key={record.requestId}>
                        <Row
                          name={
                            <span role="heading" aria-level={3}>
                              {t(sending ? 'sending' : 'unknownCreate')}
                            </span>
                          }
                          sub={ownIntent ? <span lang="und">{ownIntent.label}</span> : t('memoryLost')}
                        />
                        {!sending && (
                          <PLine>
                            <span role="status">{t('unknownCreateBody')}</span>
                          </PLine>
                        )}
                        {ownIntent?.purpose && (
                          <PLine>
                            <span lang="und">{ownIntent.purpose}</span>
                          </PLine>
                        )}
                        <PLine>
                          {t('request')}{' '}
                          <span data-testid="subaccounts__ref" className="app-mono" lang="zxx">
                            <ShortReference id={record.requestId} />
                          </span>
                        </PLine>
                        <PLine>{t('referenceBoundary')}</PLine>
                        <PLine>{t('lookup')}</PLine>
                        <PFoot>
                          <Key variant="quiet" onClick={reload}>
                            {t('records')}
                          </Key>
                          <a className="app-link" href="/support">
                            {t('support')}
                          </a>
                        </PFoot>
                      </article>
                    );
                  })}
                  {visibleReceipts.map((receipt) => (
                    <article data-testid="subaccounts__request" key={receipt.record.requestId}>
                      <Row
                        name={
                          <span role="heading" aria-level={3}>
                            {t(receipt.result === 'refused' ? 'refused' : 'createdReceipt')}
                          </span>
                        }
                        sub={<span lang="und">{receipt.original.label}</span>}
                      />
                      <PLine>
                        <span role="status">{t(receipt.result === 'refused' ? 'refusedBody' : 'createdReceipt')}</span>
                      </PLine>
                      {receipt.original.purpose && (
                        <PLine>
                          <span lang="und">{receipt.original.purpose}</span>
                        </PLine>
                      )}
                      {receipt.id && (
                        <PLine>
                          {t('target')}{' '}
                          <span data-testid="subaccounts__ref" className="app-mono" lang="zxx">
                            <ShortReference id={receipt.id} />
                          </span>
                        </PLine>
                      )}
                      <PLine>
                        {t('request')}{' '}
                        <span data-testid="subaccounts__ref" className="app-mono" lang="zxx">
                          <ShortReference id={receipt.record.requestId} />
                        </span>
                      </PLine>
                      {!receipt.answer.ok && (
                        <div data-code={receipt.answer.code} className="app-pline">
                          <RefusalSentence receipt={receipt} />
                        </div>
                      )}
                      <PLine>{t('separate')}</PLine>
                      {receipt.retained && (
                        <>
                          <PLine>
                            <span role="status">{t('retained')}</span>
                          </PLine>
                          <PLine>{t('retainedBody')}</PLine>
                          <PFoot>
                            <Key variant="quiet" disabled={busy} onClick={() => void finalize(receipt)}>
                              {t('finalize')}
                            </Key>
                            <a className="app-link" href="/support">
                              {t('support')}
                            </a>
                          </PFoot>
                        </>
                      )}
                      {receipt.finalized && (
                        <PLine>
                          <span role="status">{t('finalized')}</span>
                        </PLine>
                      )}
                    </article>
                  ))}
                </Panel>
              )}
              {visibleReview && (
                <ReviewPane onClose={close}>
                  <Sheet
                    title={t('createReview')}
                    onClose={close}
                    test={false}
                    foot={
                      <Key variant="lime" disabled={busy} onClick={() => void dispatch(visibleReview)}>
                        {t('create')}
                      </Key>
                    }
                  >
                    <div lang={languageFor('title')}>
                      <Row
                        name={<strong lang="und">{visibleReview.label}</strong>}
                        sub={visibleReview.purpose ? <span lang="und">{visibleReview.purpose}</span> : undefined}
                      />
                      <Row
                        name={t('owner')}
                        sub={
                          <span data-testid="subaccounts__ref" className="app-mono" lang="zxx">
                            <ShortReference id={visibleReview.owner} />
                          </span>
                        }
                      />
                      <PLine>{t('createConsequence')}</PLine>
                      <PLine>{t('createUnknownConsequence')}</PLine>
                    </div>
                  </Sheet>
                </ReviewPane>
              )}
            </Col>
          )}
        </Grid>
      </AppScope>
    </div>
  );
}
