'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ControlDesk, type ControlAction } from '@/components/control-desk';
import {
  ALLOCATION_METHODS,
  LAUNCH_TYPES,
  PERIOD_NAMES,
  draftPayload,
  type LaunchDraftForm,
  type LaunchEventRow,
  type LaunchIssuer,
} from '@/lib/launch-issuers/model';
import '@/components/desk.css';

/**
 * A new launch draft (J-more-catalogue-14 #1). The draft is stored by svc-token and is not published: it is listed only in
 * this console until it is announced. Two founders approve exactly the fields typed here. Every figure typed is the founders'
 * own; nothing is filled in for them.
 */

const EMPTY: LaunchDraftForm = {
  id: '',
  issuerId: '',
  type: '',
  projectName: '',
  symbol: '',
  periods: ['', '', '', '', ''],
  method: '',
  perUserCap: '',
  ticketSize: '',
  price: '',
  paymentAsset: '',
  rateSource: '',
};

export function LaunchDraftDesk({
  issuers,
  drafts,
  issuersFailed,
  draftsCapped,
  userId,
}: {
  issuers: LaunchIssuer[];
  drafts: LaunchEventRow[];
  issuersFailed: string | null;
  draftsCapped: boolean;
  userId: string;
}) {
  const router = useRouter();
  const [form, setForm] = useState<LaunchDraftForm>(EMPTY);
  const set = (key: keyof LaunchDraftForm) => (value: string) => setForm((f) => ({ ...f, [key]: value }));
  const setPeriod = (i: number) => (value: string) =>
    setForm((f) => ({ ...f, periods: f.periods.map((p, j) => (j === i ? value : p)) as LaunchDraftForm['periods'] }));
  const built = draftPayload(form);
  const action: ControlAction = {
    heading: 'Save this launch as a draft',
    submitLabel: 'Ask a second founder to approve this draft',
    needsReason: false,
    reasonLabel: '',
    build: () => ({ kind: 'token.launch.event.create', event: built.ok ? built.event : '' }),
  };

  return (
    <div className="dk" data-testid="launch-draft-desk">
      <div className="adm-pagehead">
        <div>
          <h1>New launch draft</h1>
          <p>A draft is stored by svc-token and stays unpublished until two founders announce it. Times are UTC.</p>
        </div>
        <Link className="adm-btn" href="/launch">
          Launch issuers
        </Link>
      </div>
      <form className="dk-stack" aria-label="New launch" onSubmit={(e) => e.preventDefault()}>
        <div className="dk-row">
          <div className="adm-field">
            <label htmlFor="ld-launch-id">Launch id</label>
            <input id="ld-launch-id" className="adm-input" value={form.id} onChange={(e) => set('id')(e.target.value)} />
          </div>
          <div className="adm-field">
            <label htmlFor="ld-issuer">Issuer</label>
            <select id="ld-issuer" className="adm-select" value={form.issuerId} onChange={(e) => set('issuerId')(e.target.value)}>
              <option value="">Choose</option>
              {issuers.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name} ({i.state})
                </option>
              ))}
            </select>
          </div>
          <div className="adm-field">
            <label htmlFor="ld-type">Type</label>
            <select id="ld-type" className="adm-select" value={form.type} onChange={(e) => set('type')(e.target.value)}>
              <option value="">Choose</option>
              {LAUNCH_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="dk-row">
          <div className="adm-field">
            <label htmlFor="ld-project-name">Project name</label>
            <input
              id="ld-project-name"
              className="adm-input"
              value={form.projectName}
              onChange={(e) => set('projectName')(e.target.value)}
            />
          </div>
          <div className="adm-field">
            <label htmlFor="ld-symbol">Symbol</label>
            <input id="ld-symbol" className="adm-input" value={form.symbol} onChange={(e) => set('symbol')(e.target.value)} />
          </div>
        </div>
        <div className="dk-row">
          {PERIOD_NAMES.map((name, i) => (
            <div key={name} className="adm-field">
              <label htmlFor={`ld-period-${i}`}>{name} (UTC)</label>
              <input
                id={`ld-period-${i}`}
                className="adm-input"
                type="datetime-local"
                value={form.periods[i]}
                onChange={(e) => setPeriod(i)(e.target.value)}
              />
            </div>
          ))}
        </div>
        <div className="dk-row">
          <div className="adm-field">
            <label htmlFor="ld-allocation-method">Allocation method</label>
            <select id="ld-allocation-method" className="adm-select" value={form.method} onChange={(e) => set('method')(e.target.value)}>
              <option value="">Not set</option>
              {ALLOCATION_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </div>
          <div className="adm-field">
            <label htmlFor="ld-cap-per-account-blank-not-set">Cap per account (blank: not set)</label>
            <input
              id="ld-cap-per-account-blank-not-set"
              className="adm-input"
              inputMode="decimal"
              value={form.perUserCap}
              onChange={(e) => set('perUserCap')(e.target.value)}
            />
          </div>
          <div className="adm-field">
            <label htmlFor="ld-ticket-size-blank-not-set">Ticket size (blank: not set)</label>
            <input
              id="ld-ticket-size-blank-not-set"
              className="adm-input"
              inputMode="decimal"
              value={form.ticketSize}
              onChange={(e) => set('ticketSize')(e.target.value)}
            />
          </div>
        </div>
        <div className="dk-row">
          <div className="adm-field">
            <label htmlFor="ld-price-blank-not-set">Price (blank: not set)</label>
            <input
              id="ld-price-blank-not-set"
              className="adm-input"
              inputMode="decimal"
              value={form.price}
              onChange={(e) => set('price')(e.target.value)}
            />
          </div>
          <div className="adm-field">
            <label htmlFor="ld-currency-blank-not-set">Currency (blank: not set)</label>
            <input
              id="ld-currency-blank-not-set"
              className="adm-input"
              value={form.paymentAsset}
              onChange={(e) => set('paymentAsset')(e.target.value)}
            />
          </div>
          <div className="adm-field">
            <label htmlFor="ld-rate-source-blank-not-set">Rate source (blank: not set)</label>
            <input
              id="ld-rate-source-blank-not-set"
              className="adm-input"
              value={form.rateSource}
              onChange={(e) => set('rateSource')(e.target.value)}
            />
          </div>
        </div>
      </form>
      <ControlDesk
        key="launch-draft"
        endpoint="/api/launch/issuers"
        userId={userId}
        blockedReason={issuersFailed}
        formHold={built.ok ? null : built.message}
        action={action}
        consequence="svc-token stores the draft once under its launch id: the same id with the same details is a retry, and the same id with other details is refused. A draft is not published and moves no money."
        blockedButtonLabel="Drafts unavailable"
        onChanged={() => router.refresh()}
      />
      <section className="dk-stack" aria-labelledby="launch-drafts-h">
        <h2 id="launch-drafts-h">Stored drafts</h2>
        {draftsCapped && (
          <p className="dk-muted" role="note">
            These are the drafts among the launches opening latest; older drafts are not listed here.
          </p>
        )}
        {drafts.length === 0 ? (
          <p className="dk-muted">No draft is stored.</p>
        ) : (
          <ul aria-label="Stored drafts">
            {drafts.map((d) => (
              <li key={d.id} data-launch={d.id}>
                {d.projectName} ({d.symbol}) <code>{d.id}</code> for {d.issuer.name}, revision {d.revision}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
