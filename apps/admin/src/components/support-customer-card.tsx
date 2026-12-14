'use client';

import { useCallback, useRef, useState } from 'react';
import { useResource } from '@/lib/hooks/use-resource';
import { formatAsOf, formatWhen } from '@/lib/as-of';
import { fetchCustomerCard, postSupportAction, type ActionReply } from '@/lib/support/browser';
import { LINK_RECORD_ID_MAX, TICKET_LINK_KINDS, type TicketLinkKind } from '@/lib/support/model';
import type { SupportCustomerView } from '@/lib/support/types';
import { ActionOutcome } from './support-action-parts';

function accountWords(view: SupportCustomerView | null): { state: string; why: string | null; code: string | null } {
  if (!view) return { state: 'unread', why: 'The console could not reach svc-support for the account.', code: null };
  const a = view.account;
  if (a.kind === 'failed') return { state: 'unread', why: a.message, code: a.code ?? null };
  if (a.data.status === 'unread') {
    return {
      state: 'unread',
      why: a.data.reason === 'plane_dark' ? 'svc-identity could not be reached, so the account state is not known.' : 'Not read.',
      code: a.data.reason,
    };
  }
  return { state: a.data.state.status, why: null, code: null };
}

function orderWords(view: SupportCustomerView | null): { order: string; why: string | null; code: string | null } {
  if (!view) return { order: 'unread', why: 'The console could not reach svc-support for the related orders.', code: null };
  if (view.orders.kind === 'failed') return { order: 'unread', why: view.orders.message, code: view.orders.code ?? null };
  if (view.orders.data.length === 0) return { order: 'none', why: 'This request names no order.', code: null };
  return { order: view.orders.data.join(', '), why: null, code: null };
}

const KIND_WORDS: Readonly<Record<TicketLinkKind, string>> = { order: 'Order', withdrawal: 'Withdrawal', deposit: 'Deposit' };

export interface LinkForm {
  readonly kind: TicketLinkKind;
  readonly recordId: string;
}

export const emptyLinkForm: LinkForm = { kind: 'order', recordId: '' };

export interface CustomerCardViewProps {
  readonly view: SupportCustomerView | null;
  readonly reading: boolean;
  readonly form: LinkForm;
  readonly linking: boolean;
  readonly outcome: ActionReply | null;
  readonly onRead: () => void;
  readonly onField: (patch: Partial<LinkForm>) => void;
  readonly onLink: () => void;
}

function LinkedRecords({ view }: { view: SupportCustomerView }) {
  const links = view.links;
  if (links.kind === 'failed') {
    return (
      <p className="dk-why" data-testid="customer-links-failed" data-code={links.code ?? undefined}>
        {links.message}
      </p>
    );
  }
  if (links.data.length === 0) {
    return (
      <p className="dk-muted" data-testid="customer-links-none">
        No order, withdrawal or deposit is linked to this request yet.
      </p>
    );
  }
  return (
    <ul className="dk-stack" aria-label="Linked records" data-testid="customer-links">
      {links.data.map((l) => (
        <li key={`${l.kind}:${l.recordId}`} data-kind={l.kind} data-record={l.recordId}>
          <strong>{KIND_WORDS[l.kind]}</strong> <span className="dk-packet">{l.recordId}</span>
          <span className="dk-muted"> · linked {formatWhen(l.linkedAt)}</span>
          {l.recoveryRequired && <span className="dk-why"> · outcome not known: marked for recovery</span>}
        </li>
      ))}
    </ul>
  );
}

export function CustomerCardView(p: CustomerCardViewProps) {
  const { view, reading } = p;
  const words = accountWords(view);
  const related = orderWords(view);
  const tier = view && view.account.kind === 'ok' && view.account.data.status === 'read' ? view.account.data.state.kycTier : null;
  const recordId = p.form.recordId.trim();
  const tooLong = recordId.length > LINK_RECORD_ID_MAX;
  const canLink = recordId !== '' && !tooLong && !p.linking;
  return (
    <section className="dk-stack" aria-label="Customer" data-testid="customer-card">
      <div className="dk-row">
        <h4>Customer</h4>
        <button type="button" className="adm-btn" onClick={p.onRead} disabled={reading}>
          {reading ? 'Reading…' : 'Read again'}
        </button>
        {view && <span className="dk-asof">As of {formatAsOf(view.asOf)}</span>}
      </div>
      <dl className="dk-kv">
        <dt>Account state</dt>
        <dd>
          {reading && !view ? (
            <span className="dk-muted">Reading…</span>
          ) : (
            <>
              <span data-testid="customer-account-state" data-code={words.code ?? undefined}>
                {words.state}
              </span>
              {tier !== null && <span className="dk-muted"> · verification tier {String(tier)}</span>}
              {words.why && <span className="dk-why"> {words.why}</span>}
            </>
          )}
        </dd>
        <dt>Related order</dt>
        <dd>
          {reading && !view ? (
            <span className="dk-muted">Reading…</span>
          ) : (
            <>
              <span data-testid="customer-related-order" data-code={related.code ?? undefined}>
                {related.order}
              </span>
              {related.why && <span className="dk-muted"> {related.why}</span>}
            </>
          )}
        </dd>
      </dl>

      <h5>Linked records</h5>
      {view ? <LinkedRecords view={view} /> : !reading && <p className="dk-why">The linked records could not be read.</p>}
      <form
        className="dk-stack"
        aria-label="Link a record"
        data-testid="link-record"
        onSubmit={(e) => {
          e.preventDefault();
          if (canLink) p.onLink();
        }}
      >
        <p className="dk-muted">
          Link the customer’s own order, withdrawal or deposit to this request. svc-support links it only when the service that holds it
          says it already belongs to this customer.
        </p>
        <div className="dk-row">
          <div className="adm-field">
            <label htmlFor="sd-link-kind">Kind</label>
            <select
              id="sd-link-kind"
              className="adm-input"
              value={p.form.kind}
              disabled={p.linking}
              onChange={(e) => p.onField({ kind: e.target.value as TicketLinkKind })}
            >
              {TICKET_LINK_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_WORDS[k]}
                </option>
              ))}
            </select>
          </div>
          <div className="adm-field">
            <label htmlFor="sd-link-record">Record id</label>
            <input
              id="sd-link-record"
              className="adm-input"
              value={p.form.recordId}
              autoComplete="off"
              spellCheck={false}
              disabled={p.linking}
              onChange={(e) => p.onField({ recordId: e.target.value })}
            />
          </div>
        </div>
        <div className="dk-row">
          <button type="submit" className="adm-btn" data-tone="primary" disabled={!canLink}>
            {p.linking ? 'Linking…' : 'Link to this request'}
          </button>
          {tooLong && <span className="dk-why">A record id is at most {LINK_RECORD_ID_MAX} characters.</span>}
        </div>
        <ActionOutcome reply={p.outcome} testId="link-record-outcome" />
      </form>
    </section>
  );
}

export function CustomerCard({ ticketId }: { ticketId: string }) {
  const [view, setView] = useState<SupportCustomerView | null>(null);
  const [reading, setReading] = useState(true);
  const [form, setForm] = useState<LinkForm>(emptyLinkForm);
  const [linking, setLinking] = useState(false);
  const [outcome, setOutcome] = useState<ActionReply | null>(null);
  const seq = useRef(0);
  const lock = useRef(false);

  const read = useCallback(async () => {
    const mine = ++seq.current;
    setReading(true);
    const next = await fetchCustomerCard(ticketId);
    if (mine === seq.current) {
      setView(next);
      setReading(false);
    }
  }, [ticketId]);

  useResource(() => read(), `support-customer:${ticketId}`);

  async function link() {
    const recordId = form.recordId.trim();
    if (lock.current || recordId === '' || recordId.length > LINK_RECORD_ID_MAX) return;
    lock.current = true;
    setLinking(true);
    try {
      const reply = await postSupportAction({ action: 'link_record', ticketId, kind: form.kind, recordId });
      setOutcome(reply);
      if (reply.ok) setForm((f) => ({ ...f, recordId: '' }));
      await read();
    } finally {
      lock.current = false;
      setLinking(false);
    }
  }

  return (
    <CustomerCardView
      view={view}
      reading={reading}
      form={form}
      linking={linking}
      outcome={outcome}
      onRead={() => void read()}
      onField={(patch) => {
        setOutcome(null);
        setForm((f) => ({ ...f, ...patch }));
      }}
      onLink={() => void link()}
    />
  );
}
