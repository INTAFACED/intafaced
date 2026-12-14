'use client';

import { useCallback, useRef, useState } from 'react';
import type { SupportTicket } from '@intafaced/contracts';
import { useResource } from '@/lib/hooks/use-resource';
import { formatAsOf, formatWhen } from '@/lib/as-of';
import { shortId } from '@/lib/desk/desk-model';
import { fetchAccountFreezes, postSupportAction, type ActionReply } from '@/lib/support/browser';
import { FREEZE_REASON_MAX } from '@/lib/support/model';
import type { SupportAccountFreezesView } from '@/lib/support/types';
import { ActionOutcome, ConfirmStep } from './support-action-parts';

export interface AccountFreezeViewProps {
  readonly ticket: Pick<SupportTicket, 'id' | 'status'>;
  readonly records: SupportAccountFreezesView | null;
  readonly reading: boolean;
  readonly reason: string;
  readonly armed: boolean;
  readonly busy: boolean;
  readonly outcome: ActionReply | null;
  readonly onRead: () => void;
  readonly onReason: (reason: string) => void;
  readonly onArm: (on: boolean) => void;
  readonly onSend: () => void;
}

function FreezeRecords({ records, reading }: { records: SupportAccountFreezesView | null; reading: boolean }) {
  if (!records) return <p className="dk-muted">{reading ? 'Reading the freezes…' : 'The freezes could not be read.'}</p>;
  const part = records.freezes;
  if (part.kind === 'failed') {
    return (
      <p className="dk-why" data-testid="account-freeze-records-failed" data-code={part.code ?? undefined}>
        {part.message}
      </p>
    );
  }
  if (part.data.length === 0) {
    return (
      <p className="dk-muted" data-testid="account-freeze-records-none">
        svc-identity holds no freeze asked from this request.
      </p>
    );
  }
  return (
    <ul className="dk-stack" aria-label="Freezes asked from this request" data-testid="account-freeze-records">
      {part.data.map((r) => (
        <li key={r.id} data-audit={r.id}>
          <strong>{r.restrictionSet ? 'Trading restricted' : 'Already restricted'}</strong> · {formatWhen(r.recordedAt)} · by{' '}
          {shortId(r.operatorId)} · audit row <span className="dk-packet">{r.id}</span>
          <p className="dk-muted" style={{ overflowWrap: 'anywhere' }}>
            {r.reason}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function AccountFreezeView(p: AccountFreezeViewProps) {
  const closed = p.ticket.status === 'closed';
  const reason = p.reason.trim();
  const why =
    reason === ''
      ? 'Write why the account must be frozen first.'
      : reason.length > FREEZE_REASON_MAX
        ? `The reason can be at most ${FREEZE_REASON_MAX} characters.`
        : null;
  return (
    <section className="dk-stack" aria-label="Account freeze" data-testid="account-freeze">
      <div className="dk-row">
        <h4>Freeze the customer’s account</h4>
        <button type="button" className="adm-btn" onClick={p.onRead} disabled={p.reading}>
          {p.reading ? 'Reading…' : 'Read again'}
        </button>
        {p.records && <span className="dk-asof">As of {formatAsOf(p.records.asOf)}</span>}
      </div>
      <p className="dk-muted">
        Asks svc-identity to restrict this customer’s trading, recorded with an audit row. New orders are refused and agent permissions
        stop. Their own wallet and funds are not touched, and support cannot lift it.
      </p>
      <FreezeRecords records={p.records} reading={p.reading} />
      {closed ? (
        <p className="dk-why" data-testid="account-freeze-closed">
          This request is closed. A freeze is asked from an open request.
        </p>
      ) : (
        <>
          <div className="adm-field">
            <label htmlFor="sd-freeze-reason">Reason (required, kept in the audit row)</label>
            <input
              id="sd-freeze-reason"
              className="adm-input"
              value={p.reason}
              maxLength={FREEZE_REASON_MAX}
              autoComplete="off"
              disabled={p.busy || p.armed}
              onChange={(e) => p.onReason(e.target.value)}
            />
          </div>
          {p.armed ? (
            <ConfirmStep
              title="Freeze this customer’s account?"
              consequence="svc-identity restricts their trading at once: new orders are refused and their agent permissions stop. Their funds are not moved. Support cannot lift it."
              confirmLabel="Yes, freeze the account"
              busy={p.busy}
              onConfirm={p.onSend}
              onCancel={() => p.onArm(false)}
            />
          ) : (
            <div className="dk-row">
              <button type="button" className="adm-btn" data-tone="danger" disabled={why !== null || p.busy} onClick={() => p.onArm(true)}>
                Ask to freeze the account
              </button>
              {why && p.reason !== '' && <span className="dk-why">{why}</span>}
            </div>
          )}
        </>
      )}
      <ActionOutcome reply={p.outcome} testId="account-freeze-outcome" />
    </section>
  );
}

export function AccountFreeze({ ticket, onDone }: { ticket: SupportTicket; onDone?: () => void }) {
  const [records, setRecords] = useState<SupportAccountFreezesView | null>(null);
  const [reading, setReading] = useState(true);
  const [reason, setReason] = useState('');
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<ActionReply | null>(null);
  const seq = useRef(0);
  const lock = useRef(false);

  const read = useCallback(async () => {
    const mine = ++seq.current;
    setReading(true);
    const next = await fetchAccountFreezes(ticket.id);
    if (mine === seq.current) {
      setRecords(next);
      setReading(false);
    }
  }, [ticket.id]);

  useResource(() => read(), `support-freezes:${ticket.id}`);

  async function send() {
    const text = reason.trim();
    if (lock.current || !armed || text === '' || text.length > FREEZE_REASON_MAX) return;
    lock.current = true;
    setBusy(true);
    try {
      const reply = await postSupportAction({ action: 'account_freeze', ticketId: ticket.id, reason: text });
      setOutcome(reply);
      setArmed(false);
      if (reply.ok) setReason('');
      await read();
      onDone?.();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <AccountFreezeView
      ticket={ticket}
      records={records}
      reading={reading}
      reason={reason}
      armed={armed}
      busy={busy}
      outcome={outcome}
      onRead={() => void read()}
      onReason={(next) => {
        setOutcome(null);
        setReason(next);
      }}
      onArm={(on) => {
        if (!busy) setArmed(on);
      }}
      onSend={() => void send()}
    />
  );
}
