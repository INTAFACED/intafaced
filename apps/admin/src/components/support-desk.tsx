'use client';

import Link from 'next/link';
import { useCallback, useRef, useState, type FormEvent } from 'react';
import { formatAsOf, formatWhen } from '@/lib/as-of';
import { shortId } from '@/lib/desk/desk-model';
import { useEventListener } from '@/lib/hooks/use-outside';
import { useResource } from '@/lib/hooks/use-resource';
import type { Part } from '@/lib/part';
import { fetchQueue, fetchTicket, postSupportAction, type ActionReply } from '@/lib/support/browser';
import { NOTE_MAX, REPLY_MAX, allowedNextStatuses, formatAge } from '@/lib/support/model';
import { SUPPORT_OPS_FORBIDDEN } from '@/lib/support/refusal';
import type { SupportQueueView, SupportTicketView, TicketDetail, TicketStatus } from '@/lib/support/types';
import './desk.css';

function Failed({ name, part }: { name: string; part: Extract<Part<unknown>, { kind: 'failed' }> }) {
  return (
    <div className="adm-callout" data-tone={part.forbidden ? 'warn' : 'danger'} role="status" data-testid="support-failed">
      <strong>{name} unavailable</strong>
      <p>{part.message}</p>
      {part.code && <p className="dk-muted">Code: {part.code}</p>}
    </div>
  );
}

function Outcome({ reply, testId }: { reply: ActionReply | null; testId: string }) {
  if (!reply) return null;
  if (reply.ok) {
    return (
      <div className="adm-callout" role="status" data-tone="ok" data-testid={testId}>
        <strong>Done</strong>
        <p>{reply.summary}</p>
      </div>
    );
  }
  const r = reply.refusal;
  return (
    <div
      className="adm-callout"
      role="alert"
      data-testid={testId}
      data-code={r.code ?? undefined}
      data-tone={r.title === SUPPORT_OPS_FORBIDDEN || r.changed === 'unknown' ? 'warn' : 'danger'}
    >
      <strong>{r.title}</strong>
      <p>{r.body}</p>
      <p>{r.next}</p>
    </div>
  );
}

function TicketThread({ detail, onDone }: { detail: TicketDetail; onDone: () => void }) {
  const t = detail.ticket;
  const nextStatuses = allowedNextStatuses(t.status);
  const [replyBody, setReplyBody] = useState('');
  const [statusNext, setStatusNext] = useState<string>(nextStatuses[0] ?? '');
  const [statusNote, setStatusNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [replyOutcome, setReplyOutcome] = useState<ActionReply | null>(null);
  const [statusOutcome, setStatusOutcome] = useState<ActionReply | null>(null);
  const effectiveStatus = (nextStatuses.includes(statusNext as TicketStatus) ? statusNext : (nextStatuses[0] ?? '')) as TicketStatus | '';
  const commentCount = detail.comments.kind === 'ok' ? detail.comments.data.length : 0;

  async function sendReply(event: FormEvent) {
    event.preventDefault();
    if (busy || t.status === 'closed' || replyBody.trim() === '') return;
    setBusy(true);
    setReplyOutcome(null);
    try {
      const res = await postSupportAction({ action: 'reply', ticketId: t.id, body: replyBody.trim(), commentCount });
      setReplyOutcome(res);
      if (res.ok) {
        setReplyBody('');
        onDone();
      }
    } finally {
      setBusy(false);
    }
  }

  async function sendStatus(event: FormEvent) {
    event.preventDefault();
    if (busy || !effectiveStatus) return;
    if (effectiveStatus === 'on_hold' && statusNote.trim() === '') return;
    setBusy(true);
    setStatusOutcome(null);
    try {
      const note = statusNote.trim();
      const res = await postSupportAction({
        action: 'status',
        ticketId: t.id,
        status: effectiveStatus,
        ...(note ? { note } : {}),
      });
      setStatusOutcome(res);
      if (res.ok) {
        setStatusNote('');
        onDone();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <dl className="dk-kv">
        <dt>Subject</dt>
        <dd>{t.subject}</dd>
        <dt>Category</dt>
        <dd>{t.category}</dd>
        <dt>Status</dt>
        <dd>{t.status}</dd>
        <dt>Customer account</dt>
        <dd>
          <Link href={`/accounts/${encodeURIComponent(t.userId)}`}>{shortId(t.userId)}</Link>
        </dd>
        <dt>Opened</dt>
        <dd>{formatWhen(t.createdAt)}</dd>
        <dt>Last updated</dt>
        <dd>{formatWhen(t.updatedAt)}</dd>
      </dl>
      <div className="adm-callout">
        <strong>What the customer wrote</strong>
        <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{t.body}</p>
      </div>

      <h4>Conversation</h4>
      {detail.comments.kind === 'failed' ? (
        <Failed name="Comments" part={detail.comments} />
      ) : detail.comments.data.length === 0 ? (
        <p className="dk-muted">No comments yet.</p>
      ) : (
        <ol className="dk-stack" aria-label="Comments">
          {detail.comments.data.map((c) => (
            <li key={c.id} className="adm-callout" data-visibility={c.visibility}>
              <strong>
                {c.visibility === 'internal' ? 'Internal note' : c.authorRole === 'operator' ? 'Staff' : 'Customer'} ·{' '}
                {formatWhen(c.createdAt)}
              </strong>
              <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{c.body}</p>
            </li>
          ))}
        </ol>
      )}

      <form className="dk-stack" onSubmit={(e) => void sendReply(e)} data-testid="support-reply-form">
        <h4>Reply to the customer</h4>
        <div className="adm-field">
          <label htmlFor="sd-reply">Message</label>
          <textarea
            id="sd-reply"
            className="adm-textarea"
            rows={4}
            maxLength={REPLY_MAX}
            value={replyBody}
            disabled={busy || t.status === 'closed'}
            onChange={(e) => setReplyBody(e.target.value)}
          />
        </div>
        <div className="dk-row">
          <button type="submit" className="adm-btn" data-tone="primary" disabled={busy || t.status === 'closed' || replyBody.trim() === ''}>
            {busy ? 'Sending…' : 'Send reply'}
          </button>
          {t.status === 'closed' && <span className="dk-why">This ticket is closed and takes no more replies.</span>}
        </div>
        <Outcome reply={replyOutcome} testId="support-reply-outcome" />
      </form>

      <form className="dk-stack" onSubmit={(e) => void sendStatus(e)} data-testid="support-status-form">
        <h4>Set status</h4>
        {nextStatuses.length === 0 ? (
          <p className="dk-muted">This ticket is {t.status} and cannot change status.</p>
        ) : (
          <>
            <div className="dk-row">
              <label htmlFor="sd-status">New status</label>
              <select
                id="sd-status"
                className="adm-input"
                value={effectiveStatus}
                disabled={busy}
                onChange={(e) => setStatusNext(e.target.value)}
              >
                {nextStatuses.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div className="adm-field">
              <label htmlFor="sd-status-note">
                {effectiveStatus === 'on_hold' ? 'Reason for hold (required; shown to customer)' : 'Note (optional)'}
              </label>
              <input
                id="sd-status-note"
                className="adm-input"
                maxLength={NOTE_MAX}
                value={statusNote}
                disabled={busy}
                onChange={(e) => setStatusNote(e.target.value)}
              />
            </div>
            <div className="dk-row">
              <button
                type="submit"
                className="adm-btn"
                data-tone="primary"
                disabled={busy || !effectiveStatus || (effectiveStatus === 'on_hold' && statusNote.trim() === '')}
              >
                {busy ? 'Saving…' : 'Save status'}
              </button>
            </div>
          </>
        )}
        <Outcome reply={statusOutcome} testId="support-status-outcome" />
      </form>
    </>
  );
}

function addressTicketId(pathname: string): string | null {
  const match = /\/support\/([0-9a-fA-F-]{36})$/.exec(pathname);
  return match ? match[1]! : null;
}

function deskAddress(ticketId: string | null): string {
  const base = window.location.pathname.replace(/\/support(\/[^/]*)?$/, '/support');
  return `${base}${ticketId ? `/${ticketId}` : ''}`;
}

export function SupportDesk({ initial, openTicketId }: { initial: SupportQueueView | null; openTicketId?: string }) {
  const [queue, setQueue] = useState<SupportQueueView | null>(initial);
  const [ticket, setTicket] = useState<SupportTicketView | null>(null);
  const [ticketId, setTicketId] = useState<string | null>(null);
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [loadingTicket, setLoadingTicket] = useState(false);
  const queueSeq = useRef(0);
  const ticketSeq = useRef(0);

  const reloadQueue = useCallback(async () => {
    const mine = ++queueSeq.current;
    setLoadingQueue(true);
    const next = await fetchQueue();
    if (mine === queueSeq.current) {
      setQueue(next);
      setLoadingQueue(false);
    }
  }, []);

  const loadOne = useCallback(async (id: string) => {
    const mine = ++ticketSeq.current;
    setLoadingTicket(true);
    const next = await fetchTicket(id);
    if (mine === ticketSeq.current) {
      setTicket(next);
      setLoadingTicket(false);
    }
  }, []);

  const open = useCallback(
    (id: string) => {
      setTicketId(id);
      setTicket(null);
      void loadOne(id);
    },
    [loadOne],
  );

  const close = useCallback(() => {
    ticketSeq.current += 1;
    setTicketId(null);
    setTicket(null);
  }, []);

  useResource(
    async () => {
      if (openTicketId) open(openTicketId);
    },
    `support-open:${openTicketId ?? ''}`,
  );

  useEventListener(typeof window === 'undefined' ? null : window, 'popstate', () => {
    const id = addressTicketId(window.location.pathname);
    if (id) open(id);
    else close();
  });

  return (
    <div className="dk" data-testid="support-desk">
      <div className="adm-pagehead">
        <div>
          <h1>Support queue</h1>
          <p>Open and waiting customer tickets. Open a ticket to read the thread, reply, or update its status.</p>
        </div>
      </div>
      <div className="dk-row">
        <button type="button" className="adm-btn" onClick={() => void reloadQueue()} disabled={loadingQueue}>
          {loadingQueue ? 'Reading…' : 'Refresh'}
        </button>
        <span className="dk-asof">{queue ? `As of ${formatAsOf(queue.asOf)}` : 'No read yet'}</span>
      </div>
      {!queue && <p className="dk-why">svc-support could not be read. Nothing is shown rather than a guess.</p>}
      {queue && queue.queue.kind === 'failed' && <Failed name="Support queue" part={queue.queue} />}
      {queue && queue.queue.kind === 'ok' && (
        <>
          {queue.queue.data.entries.length === 0 ? (
            <p className="dk-muted" data-testid="queue-empty">
              svc-support says the queue is empty: no open or waiting tickets.
            </p>
          ) : (
            <div className="dk-table-wrap" role="region" aria-label="Support queue" tabIndex={0}>
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Subject</th>
                    <th>Category</th>
                    <th>Status</th>
                    <th>Waiting</th>
                    <th>Open</th>
                  </tr>
                </thead>
                <tbody>
                  {queue.queue.data.entries.map((e) => (
                    <tr key={e.ticketId} data-selected={ticketId === e.ticketId}>
                      <td>{e.subject}</td>
                      <td>{e.category}</td>
                      <td>{e.status}</td>
                      <td>{formatAge(e.ageMs)}</td>
                      <td>
                        <button
                          type="button"
                          className="adm-btn"
                          aria-pressed={ticketId === e.ticketId}
                          onClick={() => {
                            window.history.pushState(null, '', deskAddress(e.ticketId));
                            open(e.ticketId);
                          }}
                        >
                          Open
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {ticketId && (
        <section className="dk-stack" aria-label="Ticket" data-testid="ticket-detail">
          <div className="dk-row">
            <h3>Ticket {shortId(ticketId)}</h3>
            <button
              type="button"
              className="adm-btn"
              onClick={() => {
                window.history.pushState(null, '', deskAddress(null));
                close();
              }}
            >
              Back to the queue
            </button>
            <span className="dk-asof">{ticket ? `As of ${formatAsOf(ticket.asOf)}` : 'Reading…'}</span>
          </div>
          {loadingTicket && !ticket && <p className="dk-muted">Reading the ticket…</p>}
          {ticket && ticket.detail.kind === 'failed' && <Failed name="Ticket" part={ticket.detail} />}
          {ticket && ticket.detail.kind === 'ok' && (
            <TicketThread
              key={ticket.detail.data.ticket.id}
              detail={ticket.detail.data}
              onDone={() => {
                if (ticketId) void Promise.all([loadOne(ticketId), reloadQueue()]);
              }}
            />
          )}
        </section>
      )}
    </div>
  );
}
