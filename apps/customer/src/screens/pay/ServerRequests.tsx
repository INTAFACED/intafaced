import { useCallback, useMemo, useRef, useState } from 'react';
import { Button, EmptyState, StatusNote } from '@intafaced/ui/lit';
import { CheckField, KeyValue, SelectField, Skeleton, StatusChip, TextField } from '@intafaced/ui/lit/templates';
import { useSession } from '../../features/session/session';
import { resolveHandle } from '../../data/identity';
import { fmtAmount } from '../../data';
import { usePreferences } from '../../shared/preferences';
import { stamp } from '../money/time';
import type { ApiResult } from '../../shared/api';
import { useKept } from '../../shared/kept';
import { keyOf } from '../../shared/object-key';
import { useResource } from '../../shared/resource';
import { cleanAmount, cleanNote, createPersonalPayApi, NOTE_MAX, confirmWithStepUp, personSendStepUp } from './deps';
import {
  createRequestsApi,
  reportReasons,
  requestTransferId,
  type ReminderFacts,
  type ReportReason,
  type RequestSafety,
  type ServerRequest,
} from '../../features/pay/personal/requests';
import { requestsCopy } from './requests-copy';
import { stepUpAgain, stepUpProblem } from './send-step-up';

const EXPIRY_DAYS = [1, 7, 30] as const;

const who = (handle: string | null, userId: string) => handle ?? userId;
const failureWhy = (result: { message: string; code?: string }) => result.code ?? result.message;

/** Plain words for the bank's typed refusals on requests; anything else is named as the bank answered it. */
const REFUSAL_WORDS = {
  'bank.personal_request_remind_capped': 'refusedCapped',
  'bank.personal_request_unavailable': 'refusedUnavailable',
  'bank.personal_request_expired': 'refusedExpired',
  'bank.personal_request_closed': 'refusedClosed',
  'bank.personal_request_claim_held': 'refusedInFlight',
  'bank.reminder_policy_unset': 'refusedUnset',
} as const;
function useRefusal() {
  const { t } = requestsCopy.useCopy();
  return (result: { message: string; code?: string }) => {
    const key = result.code ? REFUSAL_WORDS[result.code as keyof typeof REFUSAL_WORDS] : undefined;
    return key ? t(key) : t('failed', { why: failureWhy(result) });
  };
}

/** An ask stays open to the end of a whole UTC day, `days` days from today, so the same ask made again today closes at the same moment. */
export function askExpiry(now: Date, days: number): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days + 1) - 1000).toISOString();
}

/** `ask:<payer>:<16 hex of SHA-256 over coin, amount, note and closing time>`: at most 57 characters. */
export async function askKey(payerUserId: string, asset: string, amount: string, note: string | null, expiresAt: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode([asset, amount, note ?? '', expiresAt].join('\n')));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `ask:${payerUserId}:${hex.slice(0, 16)}`;
}

/** Ask a person by handle (PP-send-request-12): a review first, then one request on a business key. No money moves. */
export function AskAPerson({ assets, onSent }: { assets: string[]; onSent: () => void }) {
  const { api, userId } = useSession();
  const requests = useMemo(() => createRequestsApi(api), [api]);
  const { t } = requestsCopy.useCopy();
  const refusal = useRefusal();
  const { timeZone } = usePreferences();
  const [handle, setHandle] = useState('');
  const [asset, setAsset] = useState(assets[0] ?? '');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [days, setDays] = useState<number>(7);
  const [problem, setProblem] = useState<string | null>(null);
  const [review, setReview] = useState<{
    payerUserId: string;
    handle: string;
    asset: string;
    amount: string;
    note: string | null;
    expiresAt: string;
    key: string;
  } | null>(null);
  const [sent, setSent] = useState<ServerRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const chosen = assets.includes(asset) ? asset : (assets[0] ?? '');
  const valid = cleanAmount(amount);
  const blocker = handle.trim() === '' ? t('askNeedWho') : valid === null ? t('askNeedAmount') : null;

  async function toReview() {
    if (blocker !== null || valid === null || busy) return;
    setBusy(true);
    setProblem(null);
    const found = await resolveHandle(api, handle);
    setBusy(false);
    if (found.kind === 'notFound') return setProblem(t('askNotFound', { handle: handle.trim().replace(/^@/, '') }));
    if (found.kind !== 'found') return setProblem(t('askLookupFailed'));
    if (found.self || found.userId === userId) return setProblem(t('askSelf'));
    const expiresAt = askExpiry(new Date(), days);
    // The business key of this ask is what it asks: the same person, coin, amount, note and closing day. A lost reply, a
    // second press or the same ask reviewed again after a reload is the same request, never a second one.
    const key = await askKey(found.userId, chosen, valid, cleanNote(note), expiresAt);
    setReview({ payerUserId: found.userId, handle: found.handle, asset: chosen, amount: valid, note: cleanNote(note), expiresAt, key });
  }

  async function send() {
    if (!review || busy) return;
    setBusy(true);
    setProblem(null);
    const result = await requests.create({
      payerUserId: review.payerUserId,
      assetId: review.asset,
      amount: review.amount,
      ...(review.note ? { note: review.note } : {}),
      expiresAt: review.expiresAt,
      idempotencyKey: review.key,
    });
    setBusy(false);
    if (!result.ok) return setProblem(refusal(result));
    setSent(result.data);
    setReview(null);
    onSent();
  }

  if (sent)
    return (
      <div className="lt-stack" data-testid="request-sent" data-request-id={sent.requestId}>
        <h3>{t('sentTitle', { handle: who(sent.payerHandle, sent.payerUserId) })}</h3>
        <p className="lt-hint">{t('sentBody')}</p>
        <div className="lt-actions">
          <a className="lt-button lt-button-primary" href={`/pay/request/${sent.requestId}`}>
            {t('sentOpen')}
          </a>
          <Button
            tone="quiet"
            onClick={() => {
              setSent(null);
              setHandle('');
              setAmount('');
              setNote('');
            }}
          >
            {t('sentAnother')}
          </Button>
        </div>
      </div>
    );

  if (review)
    return (
      <section className="lt-stack" aria-label={t('reviewTitle')} data-testid="request-review">
        <h3>{t('reviewTitle')}</h3>
        <KeyValue
          rows={[
            { label: t('reviewTo'), value: <span data-testid="request-review-to">@{review.handle}</span> },
            {
              label: t('reviewAmount'),
              value: (
                <span data-testid="request-review-amount">
                  {fmtAmount(review.amount, { places: 18 })} {review.asset}
                </span>
              ),
            },
            { label: t('reviewNote'), value: <span data-testid="request-review-note">{review.note ?? t('reviewNoNote')}</span> },
            { label: t('reviewExpires'), value: stamp(review.expiresAt, timeZone, Date.now()) },
          ]}
        />
        <p className="lt-hint" data-testid="request-review-no-money">
          {t('reviewNoMoney')}
        </p>
        {problem ? <StatusNote tone="error">{problem}</StatusNote> : null}
        <div className="lt-actions">
          <Button tone="primary" size="lg" onClick={() => void send()} disabled={busy} data-testid="request-send">
            {t('reviewSend')}
          </Button>
          <Button tone="quiet" size="lg" onClick={() => setReview(null)} disabled={busy}>
            {t('reviewEdit')}
          </Button>
        </div>
      </section>
    );

  return (
    <form
      className="lt-stack"
      aria-label={t('askTitle')}
      data-testid="request-ask"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void toReview();
      }}
    >
      <h3>{t('askTitle')}</h3>
      <p className="lt-hint">{t('askIntro')}</p>
      <TextField
        id="request-ask-who"
        label={t('askWho')}
        type="text"
        value={handle}
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        placeholder={t('askWhoPlaceholder')}
        onChange={setHandle}
      />
      <SelectField id="request-ask-asset" label={t('askAsset')} value={chosen} options={assets} onChange={setAsset} />
      <TextField
        id="request-ask-amount"
        label={t('askAmount')}
        type="text"
        inputMode="decimal"
        value={amount}
        autoComplete="off"
        placeholder="0"
        onChange={setAmount}
      />
      <TextField
        id="request-ask-note"
        label={t('askNote')}
        type="text"
        value={note}
        maxLength={NOTE_MAX}
        autoComplete="off"
        onChange={setNote}
      />
      <SelectField
        id="request-ask-expiry"
        label={t('askExpiry')}
        value={String(days)}
        options={EXPIRY_DAYS.map((d) => ({
          value: String(d),
          label: d === 1 ? t('askExpiryDay') : t('askExpiryDays', { days: String(d) }),
        }))}
        onChange={(value) => setDays(Number(value))}
      />
      {problem ? <StatusNote tone="error">{problem}</StatusNote> : null}
      <Button type="submit" tone="primary" size="lg" block disabled={blocker !== null || busy} data-testid="request-ask-review">
        {blocker ?? t('askReview')}
      </Button>
    </form>
  );
}

/** A request's status in words; the kit's chip carries the mark. Nothing moved on a request that closed unpaid, so it is drawn neutral. */
function RequestStatus({ status }: { status: ServerRequest['status'] }) {
  const { t } = requestsCopy.useCopy();
  return (
    <span data-testid="request-status" data-status={status}>
      <StatusChip
        status={status === 'open' ? 'pending' : status === 'paid' ? 'done' : 'failed'}
        returned={status !== 'open' && status !== 'paid'}
        label={t(`status_${status}`)}
      />
    </span>
  );
}

/** The person's requests from the bank: asked of them, and asked by them, each with its status. */
export function RequestLists({ revision }: { revision: number }) {
  const { api } = useSession();
  const requests = useMemo(() => createRequestsApi(api), [api]);
  const { t } = requestsCopy.useCopy();
  // The lists keep showing while they are read again.
  const [attempt, setAttempt] = useState(0);
  const read = useResource(
    async (signal): Promise<ApiResult<{ incoming: ServerRequest[]; outgoing: ServerRequest[] } | 'error'>> => {
      const [incoming, outgoing] = await Promise.all([requests.list('incoming', signal), requests.list('outgoing', signal)]);
      return { ok: true, data: incoming.ok && outgoing.ok ? { incoming: incoming.data, outgoing: outgoing.data } : 'error' };
    },
    `pay:request-lists:${keyOf(requests)}:${revision}:${attempt}`,
  );
  const lists = useKept(read.resource.status === 'ready' ? read.resource.data : null) ?? 'loading';
  if (lists === 'loading')
    return (
      <div aria-busy="true" data-testid="request-lists-loading">
        <Skeleton shape="rows" count={2} />
      </div>
    );
  if (lists === 'error')
    return (
      <StatusNote
        tone="error"
        title={t('listFailed')}
        actions={<Button onClick={() => setAttempt((n) => n + 1)}>{t('listRetry')}</Button>}
      />
    );
  return (
    <>
      {(['incoming', 'outgoing'] as const).map((direction) => (
        <section
          key={direction}
          className="lt-stack"
          aria-label={t(direction === 'incoming' ? 'incomingTitle' : 'outgoingTitle')}
          data-testid={`requests-${direction}`}
        >
          <h3>{t(direction === 'incoming' ? 'incomingTitle' : 'outgoingTitle')}</h3>
          {lists[direction].length === 0 ? (
            <EmptyState title={t(direction === 'incoming' ? 'listEmptyIncoming' : 'listEmptyOutgoing')} />
          ) : (
            <ul className="lt-rows">
              {lists[direction].map((row) => (
                <li key={row.requestId} data-testid="server-request-row" data-request-id={row.requestId}>
                  <div className="lt-actions">
                    <span>
                      {fmtAmount(row.amount, { places: 18 })} {row.assetId}
                    </span>
                    <RequestStatus status={row.status} />
                  </div>
                  <div className="lt-muted">
                    {direction === 'incoming'
                      ? t('from', { handle: who(row.payeeHandle, row.payeeUserId) })
                      : t('to', { handle: who(row.payerHandle, row.payerUserId) })}
                    {row.note ? ` · ${row.note}` : ''}
                  </div>
                  <a className="lt-link" href={`/pay/request/${row.requestId}`}>
                    {t('listOpen')}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </>
  );
}

type Load = { kind: 'loading' } | { kind: 'missing' } | { kind: 'error' } | { kind: 'ok'; request: ServerRequest };

/** One request kept by the bank (/pay/request/:requestId): the payer pays, declines or reports; the asker reminds or cancels. */
export function ServerRequestRoom({ id, onMissing }: { id: string; onMissing?: () => void }) {
  const { api, userId } = useSession();
  const requests = useMemo(() => createRequestsApi(api), [api]);
  const pay = useMemo(() => createPersonalPayApi(api, userId), [api, userId]);
  const { t } = requestsCopy.useCopy();
  const refusal = useRefusal();
  const { timeZone } = usePreferences();
  const [attempt, setAttempt] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [stepUp, setStepUp] = useState<{ code: string; problem: string | null } | null>(null);
  const [reporting, setReporting] = useState<{ reason: ReportReason; block: boolean } | null>(null);
  const [safety, setSafety] = useState<RequestSafety | null>(null);
  const [reminders, setReminders] = useState<ReminderFacts | 'unset' | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const remindKey = useRef<string | null>(null);
  const confirmingCode = useRef(false);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  // The request keeps showing while it is read again. What the payer's safety check or the asker's reminders say is read
  // after it, and a request the bank does not know tells the page at once.
  const read = useResource(
    async (signal): Promise<ApiResult<Load>> => {
      const result = await requests.get(id, signal);
      if (!result.ok) {
        const missing = result.code === 'bank.personal_request_not_found' || result.status === 404;
        if (missing && !signal.aborted) onMissing?.();
        return { ok: true, data: missing ? { kind: 'missing' } : { kind: 'error' } };
      }
      if (result.data.payerUserId === userId)
        void requests.safety(id, signal).then((answer) => {
          if (!signal.aborted && answer.ok) setSafety(answer.data);
        });
      else if (result.data.payeeUserId === userId && result.data.status === 'open')
        void requests.reminders(id, signal).then((answer) => {
          if (signal.aborted) return;
          if (answer.ok) setReminders(answer.data);
          else if (answer.code === 'bank.reminder_policy_unset') setReminders('unset');
        });
      return { ok: true, data: { kind: 'ok', request: result.data } };
    },
    `pay:request:${keyOf(requests)}:${id}:${userId}:${attempt}`,
  );
  const load: Load = useKept(read.resource.status === 'ready' ? read.resource.data : null) ?? { kind: 'loading' };

  if (load.kind === 'loading')
    return (
      <div aria-busy="true" data-testid="request-room-loading">
        <Skeleton shape="keys" count={5} />
      </div>
    );
  if (load.kind === 'missing' && onMissing) return null;
  if (load.kind === 'missing')
    return (
      <EmptyState
        title={t('roomNotFound')}
        body={t('roomNotFoundBody')}
        action={
          <a className="lt-button lt-button-primary" href="/pay/request">
            {t('listOpen')}
          </a>
        }
      />
    );
  if (load.kind === 'error')
    return <StatusNote tone="error" title={t('roomLoadFailed')} actions={<Button onClick={reload}>{t('listRetry')}</Button>} />;
  const request = load.request;
  const iPay = request.payerUserId === userId;
  const payee = who(request.payeeHandle, request.payeeUserId);
  const payer = who(request.payerHandle, request.payerUserId);
  const shownAmount = fmtAmount(request.amount, { places: 18 });
  const open = request.status === 'open';

  async function payNow(stepUpApprovalId?: string) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const spaces = await pay.spaces();
    const source = spaces.ok ? spaces.data.find((space) => space.assetId === request.assetId && space.kind === 'primary') : undefined;
    if (!source) {
      setBusy(false);
      return setProblem(spaces.ok ? t('payNoSpace', { asset: request.assetId }) : refusal(spaces));
    }
    const input = {
      transferId: requestTransferId(request.requestId),
      fromSpaceId: source.id,
      toUserId: request.payeeUserId,
      amount: request.amount,
      requestId: request.requestId,
    };
    const outcome = await pay.send(stepUpApprovalId ? { ...input, stepUpApprovalId } : input);
    setBusy(false);
    if (outcome.ok) {
      setConfirming(false);
      setStepUp(null);
      setReceipt(outcome.data.ledgerTxId);
      return reload();
    }
    if (stepUpAgain(outcome.code)) return setStepUp({ code: '', problem: null });
    setProblem(refusal(outcome));
    reload();
  }

  async function confirmCode() {
    if (!stepUp || busy || confirmingCode.current) return;
    confirmingCode.current = true;
    try {
      await confirmOnce(stepUp.code);
    } finally {
      confirmingCode.current = false;
    }
  }

  async function confirmOnce(typed: string) {
    const code = typed.trim();
    const input = {
      transferId: requestTransferId(request.requestId),
      toUserId: request.payeeUserId,
      amount: request.amount,
      requestId: request.requestId,
    };
    const spaces = await pay.spaces();
    const source = spaces.ok ? spaces.data.find((space) => space.assetId === request.assetId && space.kind === 'primary') : undefined;
    if (!source) return setProblem(t('payNoSpace', { asset: request.assetId }));
    const approved = await confirmWithStepUp(api, personSendStepUp(request.assetId, { ...input, fromSpaceId: source.id }), {
      totpCode: code,
    });
    if (!approved.ok) return setStepUp({ code: '', problem: stepUpProblem(approved) });
    await payNow(approved.data.stepUpApprovalId);
  }

  async function act(run: () => Promise<{ ok: boolean } & Record<string, unknown>>, done: string) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const result = (await run()) as Awaited<ReturnType<typeof requests.decline>>;
    setBusy(false);
    if (!result.ok) {
      setProblem(refusal(result));
    } else setNote(done);
    reload();
  }

  async function remind() {
    if (busy) return;
    remindKey.current ??= `remind:${crypto.randomUUID()}`.slice(0, 64);
    setBusy(true);
    setProblem(null);
    const result = await requests.remind(request.requestId, remindKey.current);
    setBusy(false);
    // A definite answer ends this reminder; a lost reply keeps its key, so trying again is the same reminder.
    if (result.ok || result.code !== undefined) remindKey.current = null;
    if (result.ok) {
      setReminders(result.data.reminder);
      setNote(t('reminded'));
      return;
    }
    if (result.code === 'bank.reminder_policy_unset') setReminders('unset');
    setProblem(refusal(result));
    const read = await requests.reminders(request.requestId);
    if (read.ok) setReminders(read.data);
  }

  async function report() {
    if (!reporting || busy) return;
    setBusy(true);
    setProblem(null);
    const result = await requests.report(request.requestId, reporting.reason, reporting.block);
    setBusy(false);
    if (!result.ok) return setProblem(refusal(result));
    setReporting(null);
    setSafety(result.data.safety);
    reload();
  }

  return (
    <div className="lt-stack" data-testid="request-room" data-request-id={request.requestId} data-status={request.status}>
      <p className="lt-hint">{iPay ? t('roomLineIncoming', { handle: payee }) : t('roomLineOutgoing', { handle: payer })}</p>
      <div data-testid="request-facts">
        <KeyValue
          rows={[
            { label: iPay ? t('roomFrom') : t('roomTo'), value: <span data-testid="request-who">@{iPay ? payee : payer}</span> },
            {
              label: t('roomAmount'),
              value: (
                <span data-testid="request-amount">
                  {shownAmount} {request.assetId}
                </span>
              ),
            },
            { label: t('roomNote'), value: <span data-testid="request-note">{request.note ?? t('reviewNoNote')}</span> },
            { label: t('roomStatus'), value: <RequestStatus status={request.status} /> },
            { label: t('roomExpires'), value: stamp(request.expiresAt, timeZone, Date.now()) },
            ...(request.ledgerTxId
              ? [
                  {
                    label: t('roomReceipt'),
                    ltr: true,
                    value: (
                      <span data-testid="request-receipt" lang="zxx">
                        {request.ledgerTxId}
                      </span>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </div>

      {receipt ? (
        <p className="lt-hint" role="status" data-testid="request-paid">
          {t('paid', { receipt })}
        </p>
      ) : null}
      {note ? (
        <p className="lt-hint" role="status" data-testid="request-note-shown">
          {note}
        </p>
      ) : null}
      {problem ? (
        <StatusNote tone="error" data-testid="request-problem">
          {problem}
        </StatusNote>
      ) : null}
      {request.status === 'paid' ? <p className="lt-hint">{t('closedPaid')}</p> : null}
      {request.status === 'expired' ? <p className="lt-hint">{t('closedExpired')}</p> : null}
      {request.status === 'declined' && iPay ? <p className="lt-hint">{t('declined', { handle: payee })}</p> : null}
      {iPay && !open && !safety && !reporting ? (
        <Button tone="quiet" onClick={() => setReporting({ reason: 'scam', block: true })} disabled={busy}>
          {t('reportOnly')}
        </Button>
      ) : null}

      {iPay && safety ? (
        <div role="note" data-testid="request-safety" data-case-id={safety.caseId} data-blocked={String(safety.blocked)}>
          <StatusNote title={<span data-testid="request-case">{t('reported', { caseId: safety.caseId })}</span>}>
            <span data-testid="request-block">{safety.blocked ? t('blocked', { handle: payee }) : t('notBlocked', { handle: payee })}</span>
          </StatusNote>
        </div>
      ) : null}

      {iPay && open && !confirming && !reporting ? (
        <div className="lt-actions">
          <Button tone="primary" size="lg" onClick={() => setConfirming(true)} disabled={busy} data-testid="request-pay">
            {t('pay', { amount: shownAmount, asset: request.assetId })}
          </Button>
          <Button
            tone="secondary"
            size="lg"
            onClick={() => void act(() => requests.decline(request.requestId), t('declined', { handle: payee }))}
            disabled={busy}
          >
            {t('decline')}
          </Button>
          <Button tone="quiet" size="lg" onClick={() => setReporting({ reason: 'scam', block: true })} disabled={busy}>
            {t('report')}
          </Button>
        </div>
      ) : null}

      {iPay && open && confirming ? (
        <section className="lt-stack" aria-label={t('payConfirm')} data-testid="request-pay-review">
          <p className="lt-hint">{t('payReview', { handle: payee, amount: shownAmount, asset: request.assetId })}</p>
          {stepUp ? (
            <div className="lt-stack">
              <TextField
                id="request-step-up"
                label={t('stepUpCode')}
                inputMode="numeric"
                autoComplete="one-time-code"
                value={stepUp.code}
                onChange={(code) => setStepUp({ code, problem: null })}
              />
              {stepUp.problem ? <StatusNote tone="error">{stepUp.problem}</StatusNote> : null}
              <Button tone="primary" size="lg" onClick={() => void confirmCode()} disabled={busy}>
                {t('stepUpConfirm')}
              </Button>
            </div>
          ) : (
            <div className="lt-actions">
              <Button tone="primary" size="lg" onClick={() => void payNow()} disabled={busy} data-testid="request-pay-confirm">
                {t('payConfirm')}
              </Button>
              <Button tone="quiet" size="lg" onClick={() => setConfirming(false)} disabled={busy}>
                {t('payCancel')}
              </Button>
            </div>
          )}
        </section>
      ) : null}

      {iPay && reporting ? (
        <section className="lt-stack" aria-label={t('reportTitle')} data-testid="request-report">
          <h3>{t('reportTitle')}</h3>
          <p className="lt-hint">{t('reportBody', { handle: payee })}</p>
          <SelectField
            id="request-report-reason"
            label={t('reportReason')}
            value={reporting.reason}
            options={reportReasons.map((reason) => ({ value: reason, label: t(`reason_${reason}`) }))}
            onChange={(reason) => setReporting({ ...reporting, reason: reason as ReportReason })}
          />
          <CheckField
            label={t('reportBlock', { handle: payee })}
            checked={reporting.block}
            onChange={(block) => setReporting({ ...reporting, block })}
          />
          <div className="lt-actions">
            <Button tone="primary" size="lg" onClick={() => void report()} disabled={busy} data-testid="request-report-send">
              {t('reportSend')}
            </Button>
            <Button tone="quiet" size="lg" onClick={() => setReporting(null)} disabled={busy}>
              {t('payCancel')}
            </Button>
          </div>
        </section>
      ) : null}

      {!iPay && open ? (
        <div className="lt-stack" data-testid="request-remind-block">
          {reminders === 'unset' ? (
            <p className="lt-hint">{t('remindUnset')}</p>
          ) : reminders ? (
            <>
              <p className="lt-hint" data-testid="request-remind-count">
                {t('remindCount', { sent: String(reminders.sentInWindow), cap: String(reminders.cap) })}
              </p>
              {reminders.nextAllowedAt ? (
                <p className="lt-hint" data-testid="request-remind-next" data-next={reminders.nextAllowedAt}>
                  {t('remindNext', { when: stamp(reminders.nextAllowedAt, timeZone, Date.now()) })}
                </p>
              ) : null}
            </>
          ) : null}
          <div className="lt-actions">
            <Button tone="primary" onClick={() => void remind()} disabled={busy || reminders === 'unset'} data-testid="request-remind">
              {t('remind')}
            </Button>
            <Button tone="secondary" onClick={() => void act(() => requests.cancel(request.requestId), t('cancelled'))} disabled={busy}>
              {t('cancel')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
