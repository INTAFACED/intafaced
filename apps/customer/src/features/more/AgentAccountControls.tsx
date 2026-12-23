import { useState, type FormEvent } from 'react';
import { AGENT_LIMITS, type AgentLimit, type AgentLimitValues } from '@intafaced/contracts/agent-limits-step-up';
import type { ApiKeyList } from '@intafaced/contracts/api-keys';
import { Button, Field, Tag } from '@intafaced/ui/lit';
import { useResource } from '../../shared/resource';
import { useSession } from '../session';
import { StepUpConfirm } from '../money';
import { useWallet, utcTime, type HashedAction } from '../protocol';
import { FailureNote, ScrollTable, Section, Waiting } from './volt-parts';
import {
  canonical,
  changeAgentLimits,
  closeAgentAccount,
  hashedActionOf,
  limitsStepUp,
  moveAgentFunds,
  readAgentActivity,
  revokeAssistant,
  revokeAssistantKey,
  standingLimits,
  submitAgentAction,
  venueTotal,
  walletTypedData,
  type AgentAccount,
  type AgentActivityRow,
  type AgentConnection,
  type AgentLimitsAsk,
  type AgentNext,
  type AgentRevoke,
  type RevokeWaiting,
} from './agent-connect-api';
import { agentConnectCopy as copy } from './agent-connect-copy';
import { STEP_KEY, STEP_UP_REQUIRED, isUnlinked, refusalText, refusedNote, stepUpWords, type Note } from './agent-connect-shared';
import { downloadCsv, toCsv } from './depth-csv';

type Signed = { ok: true; signature: { digest: string; signature: string; signedBy: string } } | { ok: false; why: string };
type Signable = { prepared: { digest: string; typedData: AgentNext['prepared']['typedData'] } };

function useVenueSigner(): (next: Signable, owner: string, hashed?: HashedAction) => Promise<Signed> {
  const { t } = copy.useCopy();
  const wallet = useWallet();
  return async (next, owner, hashed) => {
    if (wallet.status !== 'connected' || !wallet.address) return { ok: false, why: t('walletNeeded') };
    const typedData = walletTypedData(next.prepared.typedData);
    if (!typedData) return { ok: false, why: t('payloadUnreadable') };
    const signed = await wallet.sign({ kind: 'typedData', typedData, hashed });
    if (signed.status === 'signed')
      return { ok: true, signature: { digest: next.prepared.digest, signature: signed.signature, signedBy: owner } };
    if (signed.status === 'rejected') return { ok: false, why: t('rejectedSignature') };
    return { ok: false, why: t('walletFailed', { reason: signed.status === 'failed' ? signed.message : signed.status }) };
  };
}

export function Said({ note }: { note: Note | null }) {
  const { t } = copy.useCopy();
  if (!note) return null;
  const toneClass = note.failed ? 'lt-refusal' : 'lt-muted';
  return (
    <p className={toneClass} role={note.failed ? 'alert' : 'status'} data-testid="agent-connect__said">
      {note.text}
      {note.unlinked && (
        <>
          {' '}
          <a className="lt-link" href="/wallet/venue">
            {t('linkWallet')}
          </a>
        </>
      )}
    </p>
  );
}

const LIMIT_KEY = {
  cap: 'limitFunding',
  maxOrderNotional: 'limitOrder',
  maxLeverage: 'limitLeverage',
  maxDailyLoss: 'limitDailyLoss',
} as const;

/** The values the confirmation is bound to: each limit in the change, from what stands to what was asked. */
function LimitsChange({ account, ask }: { account: AgentAccount; ask: AgentLimitsAsk }) {
  const { t } = copy.useCopy();
  const stands = standingLimits(account);
  const to: AgentLimitValues = ask;
  const shown = (limit: AgentLimit, value: string | null | undefined) =>
    value ? (limit === 'maxLeverage' ? t('times', { times: value }) : `${value} ${account.asset}`) : t('limitNotSet');
  return (
    <ul>
      {AGENT_LIMITS.filter((limit) => to[limit]).map((limit) => (
        <li key={limit}>
          {t(LIMIT_KEY[limit], { value: t('limitChange', { from: shown(limit, stands[limit]), to: shown(limit, to[limit]) }) })}
        </li>
      ))}
    </ul>
  );
}

export function AccountControls({ account, reload }: { account: AgentAccount; reload: () => void }) {
  const { t } = copy.useCopy();
  const { api } = useSession();
  const sign = useVenueSigner();
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  const [asked, setAsked] = useState<{ direction: 'fund' | 'withdraw'; amount: string; moveId: string } | null>(null);
  const [loosen, setLoosen] = useState<AgentLimitsAsk | null>(null);
  const { accountId, asset } = account;
  const titleId = `agent-connect-manage-${accountId}`;

  async function run(work: () => Promise<Note | null>) {
    if (busy) return;
    setBusy(t('connecting'));
    setNote(null);
    try {
      setNote(await work());
    } finally {
      setBusy(null);
      reload();
    }
  }

  async function signWaiting(view: AgentAccount): Promise<Note> {
    let sentKey: string | null = null;
    for (let i = 0; view.next && i < 3; i += 1) {
      const next = view.next;
      setBusy(t('signing', { step: STEP_KEY[next.step] ? t(STEP_KEY[next.step]!) : next.step }));
      const signed = await sign(next, view.owner, hashedActionOf(view, next));
      if (!signed.ok) return { text: t('moveWaits', { why: signed.why }), failed: true };
      const sent = await submitAgentAction(api, accountId, next.actionKey, signed.signature);
      if (!sent.ok) return refusedNote(t, sent);
      sentKey = next.actionKey;
      view = sent.data;
    }
    if (view.held)
      return { text: t('moveHeld', { message: refusalText(t, view.held) }), failed: true, unlinked: isUnlinked(view.held.code) };
    if (view.moves?.some((m) => m.actionKey === sentKey && m.state === 'refused')) return { text: t('moveRefused'), failed: true };
    if (view.next) return { text: t('notFinished'), failed: true };
    return { text: t('moved', { balance: venueTotal(view) ?? '0', asset }), failed: false };
  }

  function move(direction: 'fund' | 'withdraw', event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = canonical(String(new FormData(event.currentTarget).get('amount') ?? ''));
    if (!amount) return setNote({ text: t('amountOneBad'), failed: true });
    const ask =
      asked && asked.direction === direction && asked.amount === amount ? asked : { direction, amount, moveId: crypto.randomUUID() };
    setAsked(ask);
    void run(async () => {
      const prepared = await moveAgentFunds(api, accountId, direction, ask.moveId, amount);
      if (!prepared.ok) {
        if (prepared.reason !== 'uncertain') setAsked(null);
        return refusedNote(t, prepared);
      }
      setAsked(null);
      return signWaiting(prepared.data);
    });
  }

  function changeCap(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cap = canonical(String(new FormData(event.currentTarget).get('cap') ?? ''));
    if (!cap) return setNote({ text: t('amountOneBad'), failed: true });
    changeLimits({ cap });
  }

  function changeLimits(ask: AgentLimitsAsk, stepUpApprovalId?: string) {
    void run(async () => {
      const set = await changeAgentLimits(api, accountId, ask, stepUpApprovalId);
      const unconfirmed = !set.ok && (set.code === STEP_UP_REQUIRED || set.code === 'identity.step_up_unavailable');
      setLoosen(unconfirmed ? ask : null);
      if (set.ok) return { text: 'cap' in ask ? t('capSet', { cap: set.data.cap, asset }) : t('limitsSet'), failed: false };
      if (!unconfirmed) return { text: refusalText(t, set), failed: true };
      if (set.code !== STEP_UP_REQUIRED) return { text: t('loosenUnchecked'), failed: true };
      return stepUpApprovalId ? { text: t('loosenNotTaken'), failed: true } : null;
    });
  }

  function saveLimits(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const typed = (name: string) => String(form.get(name) ?? '').trim();
    const limits: Exclude<AgentLimitsAsk, { cap: string }> = {};
    for (const name of ['maxOrderNotional', 'maxDailyLoss'] as const) {
      if (typed(name) === '') continue;
      const amount = canonical(typed(name));
      if (!amount) return setNote({ text: t('amountOneBad'), failed: true });
      limits[name] = amount;
    }
    if (typed('maxLeverage') !== '') limits.maxLeverage = typed('maxLeverage');
    if (Object.keys(limits).length === 0) return setNote({ text: t('limitsNone'), failed: true });
    changeLimits(limits);
  }

  const close = () =>
    void run(async () => {
      const closed = await closeAgentAccount(api, accountId);
      return closed.ok ? { text: t('closed'), failed: false } : { text: refusalText(t, closed), failed: true };
    });

  const confirmation = (ask: AgentLimitsAsk) => (
    <div className="lt-stack" data-testid="agent-connect__loosen">
      <LimitsChange account={account} ask={ask} />
      <StepUpConfirm
        request={() => limitsStepUp(account, ask)}
        words={stepUpWords(t, 'loosenWhy')}
        disabled={busy !== null}
        onApproved={(id) => changeLimits(ask, id)}
      />
      <Button tone="secondary" disabled={busy !== null} onClick={() => setLoosen(null)}>
        {t('cancel')}
      </Button>
    </div>
  );

  return (
    <section className="lt-stack" data-testid="agent-connect__manage" data-account={accountId} aria-labelledby={titleId}>
      <h3 id={titleId}>
        {t('manageTitle')} <bdi lang="und">{account.name}</bdi>
      </h3>
      <p className="lt-muted" data-testid="agent-connect__room">
        {t('roomLeft', { room: account.room, cap: account.cap, asset })}
      </p>
      {account.next && (
        <div className="lt-actions">
          <p className="lt-muted">{t('waiting')}</p>
          <Button tone="secondary" disabled={busy !== null} onClick={() => void run(() => signWaiting(account))}>
            {t('signWaiting')}
          </Button>
        </div>
      )}
      <form className="lt-stack" noValidate data-testid="agent-connect__fund" onSubmit={(event) => move('fund', event)}>
        <Field label={t('moveIn', { asset })} hint={t('moveInHint')} name="amount" inputMode="decimal" autoComplete="off" />
        <div className="lt-actions">
          <Button type="submit" tone="secondary" disabled={busy !== null}>
            {t('moveInSubmit')}
          </Button>
        </div>
      </form>
      <form className="lt-stack" noValidate data-testid="agent-connect__withdraw" onSubmit={(event) => move('withdraw', event)}>
        <Field label={t('moveBack', { asset })} hint={t('moveBackHint')} name="amount" inputMode="decimal" autoComplete="off" />
        <div className="lt-actions">
          <Button type="submit" tone="secondary" disabled={busy !== null}>
            {t('moveBackSubmit')}
          </Button>
        </div>
      </form>
      {loosen && 'cap' in loosen ? (
        confirmation(loosen)
      ) : (
        <form className="lt-stack" noValidate data-testid="agent-connect__change-cap" onSubmit={changeCap}>
          <Field label={t('newCap', { asset })} hint={t('newCapHint')} name="cap" inputMode="decimal" autoComplete="off" />
          <div className="lt-actions">
            <Button type="submit" tone="secondary" disabled={busy !== null}>
              {t('newCapSubmit')}
            </Button>
          </div>
        </form>
      )}
      {loosen && !('cap' in loosen) ? (
        confirmation(loosen)
      ) : (
        <form className="lt-stack" noValidate data-testid="agent-connect__set-limits" onSubmit={saveLimits}>
          <p className="lt-muted">{t('limitsIntro')}</p>
          <Field label={t('limitOrderField', { asset })} name="maxOrderNotional" inputMode="decimal" autoComplete="off" />
          <Field label={t('limitLeverageField')} name="maxLeverage" inputMode="numeric" autoComplete="off" />
          <Field label={t('limitDailyLossField', { asset })} name="maxDailyLoss" inputMode="decimal" autoComplete="off" />
          <div className="lt-actions">
            <Button type="submit" tone="secondary" disabled={busy !== null}>
              {t('limitsSubmit')}
            </Button>
          </div>
        </form>
      )}
      <div className="lt-actions">
        <Button tone="secondary" disabled={busy !== null} onClick={close}>
          {t('close')}
        </Button>
      </div>
      {busy && (
        <p className="lt-muted" role="status">
          {busy}
        </p>
      )}
      <Said note={note} />
    </section>
  );
}

const OUTCOME_KEY = { accepted: 'outcome_accepted', refused: 'outcome_refused', failed: 'outcome_failed' } as const;

function Activity({ keyId, name }: { keyId: string; name: string }) {
  const { t } = copy.useCopy();
  const { api } = useSession();
  const { resource, reload } = useResource((signal) => readAgentActivity(api, keyId, signal), `agent-connect-activity:${keyId}`);
  const [exportFailed, setExportFailed] = useState(false);
  const outcome = (row: AgentActivityRow) => t(OUTCOME_KEY[row.outcome]);

  function exportRows(rows: readonly AgentActivityRow[]) {
    const header = [
      t('colTime'),
      t('colTool'),
      t('colOutcome'),
      t('colStatus'),
      t('colCode'),
      t('colOrder'),
      t('colVenueOrder'),
      t('colRequest'),
    ];
    const lines = rows.map((r) => [
      r.at,
      r.tool,
      outcome(r),
      String(r.status),
      r.code ?? '',
      r.order?.clientOrderId ?? '',
      r.order?.venueOrderId ?? '',
      r.requestId,
    ]);
    setExportFailed(!downloadCsv(`assistant-activity-${keyId}.csv`, toCsv(header, lines)));
  }

  return (
    <section className="lt-stack" data-testid="agent-connect__activity" data-key={keyId} aria-labelledby="agent-connect-activity">
      <h3 id="agent-connect-activity">
        {t('activityTitle')} <bdi lang="und">{name}</bdi>
      </h3>
      {resource.status === 'loading' && <Waiting label={t('activityLoading')} />}
      {resource.status === 'failed' && <FailureNote result={resource.failure} retry={reload} />}
      {resource.status === 'ready' && resource.data.rows.length === 0 && <p className="lt-muted">{t('activityEmpty')}</p>}
      {resource.status === 'ready' && resource.data.rows.length > 0 && (
        <>
          <ScrollTable
            label={t('activityTitle')}
            headers={[t('colTime'), t('colTool'), t('colOutcome'), t('colStatus'), t('colCode'), t('colOrder'), t('colVenueOrder')]}
            stack
          >
            {resource.data.rows.map((r) => (
              <tr key={r.requestId} data-request={r.requestId} data-outcome={r.outcome}>
                <td data-label={t('colTime')}>
                  <time dateTime={r.at}>{utcTime(r.at)}</time>
                </td>
                <td data-label={t('colTool')}>
                  <code lang="und">{r.tool}</code>
                </td>
                <td data-label={t('colOutcome')}>
                  <span>{outcome(r)}</span>
                </td>
                <td data-label={t('colStatus')}>
                  <span>{r.status}</span>
                </td>
                <td data-label={t('colCode')}>{r.code === null ? <span>{t('none')}</span> : <code lang="und">{r.code}</code>}</td>
                <td data-label={t('colOrder')}>
                  {r.order === null ? <span>{t('none')}</span> : <code lang="und">{r.order.clientOrderId}</code>}
                </td>
                <td data-label={t('colVenueOrder')}>
                  {r.order?.venueOrderId ? <code lang="und">{r.order.venueOrderId}</code> : <span>{t('none')}</span>}
                </td>
              </tr>
            ))}
          </ScrollTable>
          <div className="lt-actions">
            <Button tone="secondary" onClick={() => exportRows(resource.data.rows)}>
              {t('activityExport')}
            </Button>
            <Button tone="quiet" onClick={reload}>
              {t('retry')}
            </Button>
          </div>
          {exportFailed && (
            <p className="lt-refusal" role="alert">
              {t('activityExportFailed')}
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function Connections({
  connections,
  waiting,
  keys,
  accounts,
  reload,
}: {
  connections: AgentConnection[];
  waiting: RevokeWaiting[];
  keys: ApiKeyList['keys'];
  accounts: AgentAccount[];
  reload: () => void;
}) {
  const { t } = copy.useCopy();
  const { api } = useSession();
  const sign = useVenueSigner();
  const [shown, setShown] = useState<{ keyId: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);

  const revokedNote = (view: AgentRevoke): Note => ({
    text: t('revoked', { cancelled: String(view.cancels.filter((c) => c.state === 'cancelled').length) }),
    failed: false,
  });

  async function signVenueRevoke(keyId: string, owner: string, view: AgentRevoke): Promise<Note> {
    if (!view.next) return revokedNote(view);
    const signed = await sign(view.next, owner);
    if (!signed.ok) return { text: t('revokedVenueWaits', { why: signed.why }), failed: true };
    const sent = await revokeAssistant(api, keyId, { actionKey: view.next.actionKey, signature: signed.signature });
    if (!sent.ok) return { text: t('revokedVenueWaits', { why: refusalText(t, sent) }), failed: true };
    if (sent.data.next) return { text: t('revokedVenueWaits', { why: t('notFinished') }), failed: true };
    return revokedNote(sent.data);
  }

  async function run(work: () => Promise<Note>) {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      setNote(await work());
    } finally {
      setBusy(false);
      reload();
    }
  }

  const revoke = (c: AgentConnection) =>
    void run(async () => {
      const off = await revokeAssistantKey(api, c.keyId);
      if (!off.ok) return { text: refusalText(t, off), failed: true };
      const ended = await revokeAssistant(api, c.keyId);
      if (!ended.ok) return { text: refusalText(t, ended), failed: true };
      const owner = accounts.find((a) => a.accountId === c.accountId)?.owner ?? '';
      return signVenueRevoke(c.keyId, owner, ended.data);
    });

  const signWaiting = (w: RevokeWaiting) =>
    void run(async () => {
      const view = await revokeAssistant(api, w.keyId);
      if (!view.ok) return { text: t('revokedVenueWaits', { why: refusalText(t, view) }), failed: true };
      const owner = accounts.find((a) => a.accountId === w.accountId)?.owner ?? '';
      return signVenueRevoke(w.keyId, owner, view.data);
    });

  return (
    <Section className="lt-stack" title={t('connectionsTitle')} data-testid="agent-connect__connections">
      {connections.length === 0 ? (
        <p className="lt-muted">{t('connectionsEmpty')}</p>
      ) : (
        <ScrollTable label={t('connectionsTitle')} headers={[t('colKey'), t('colAccount'), t('colEnds'), t('colActions')]}>
          {connections.map((c) => {
            const name = keys.find((k) => k.id === c.keyId)?.name ?? c.keyId;
            const account = accounts.find((a) => a.accountId === c.accountId);
            const ends = c.expiry?.known ? c.expiry.expiresAt : undefined;
            return (
              <tr key={c.keyId} data-key={c.keyId}>
                <td>
                  <bdi lang="und">{name}</bdi> <Tag tone="neutral">{t('tagAgent')}</Tag>
                </td>
                <td>
                  <bdi lang="und">{account?.name ?? c.accountId}</bdi>
                </td>
                <td data-testid="agent-connect__ends">
                  {ends === undefined ? t('endUnknown') : ends === null ? t('noEnd') : <time dateTime={ends}>{utcTime(ends)}</time>}
                </td>
                <td>
                  <div className="lt-actions">
                    <Button tone="secondary" onClick={() => setShown({ keyId: c.keyId, name })}>
                      {t('activity')}
                    </Button>
                    <Button tone="secondary" disabled={busy} onClick={() => revoke(c)}>
                      {t('revoke')}
                    </Button>
                  </div>
                </td>
              </tr>
            );
          })}
        </ScrollTable>
      )}
      <Said note={note} />
      {waiting.map((w) => {
        const name = keys.find((k) => k.id === w.keyId)?.name ?? w.keyId;
        const account = accounts.find((a) => a.accountId === w.accountId)?.name ?? w.accountId;
        return (
          <div className="lt-actions" key={w.keyId} data-testid="agent-connect__revoke-waiting" data-key={w.keyId}>
            <p className="lt-muted">{t('revokeWaiting', { name, account })}</p>
            <Button tone="secondary" disabled={busy} onClick={() => signWaiting(w)}>
              {t('signVenueRevoke')}
            </Button>
          </div>
        );
      })}
      {shown && <Activity key={shown.keyId} keyId={shown.keyId} name={shown.name} />}
    </Section>
  );
}
