'use client';

import { useCallback, useRef, useState } from 'react';
import type { RateTier, RateTierDeskOutput, RateTierSetInput } from '@intafaced/contracts/api-rate-limits';
import { formatAsOf, formatWhen } from '@/lib/as-of';
import { founderMutationHeaders } from '@/lib/founder-browser';
import type { RefusalView } from '@/lib/refusal-copy';
import type { RateTierView } from '@/lib/identity-ops/rate-tiers-server';
import './desk.css';

/**
 * RATE-LIMIT TIERS (DV-limits-01, J-developer-18 #1 #2).
 *
 * The tiers in force (svc-identity: the owner value with each founder-saved tier in its place), the cost per route
 * (svc-edge's published table), how the edge counts, a form that sets one tier with a reason, and the one audit entry
 * each save wrote. Every number is a service's answer; a blank owner value shows no tier and sets none.
 */

const TIER_LABEL: Readonly<Record<RateTier['id'], string>> = {
  base: 'Base (live keys)',
  sandbox: 'Sandbox keys',
  user: 'Per-user budget (all of one account’s keys)',
};

const UNKNOWN: RefusalView = {
  title: 'The outcome is not known',
  body: 'The console could not tell whether that went through.',
  next: 'Read the tiers again to see what is in force before saving again.',
  code: null,
  changed: 'unknown',
};

type Reply = { ok: true } | { ok: false; refusal: RefusalView };

async function postTier(input: RateTierSetInput): Promise<Reply> {
  let headers: Record<string, string>;
  try {
    headers = await founderMutationHeaders();
  } catch (error) {
    return {
      ok: false,
      refusal: {
        title: 'Nothing was sent',
        body: error instanceof Error ? error.message : 'Your founder session could not be confirmed.',
        next: 'Sign in again, then repeat the step.',
        code: null,
        changed: 'no',
      },
    };
  }
  try {
    const res = await fetch('/api/identity-ops/limits/tiers', {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
      cache: 'no-store',
      credentials: 'same-origin',
    });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; refusal?: RefusalView } | null;
    if (body?.ok === true) return { ok: true };
    if (body?.ok === false && body.refusal && typeof body.refusal.title === 'string') return { ok: false, refusal: body.refusal };
    return { ok: false, refusal: UNKNOWN };
  } catch {
    return { ok: false, refusal: UNKNOWN };
  }
}

async function readTiers(): Promise<RateTierView | null> {
  try {
    const res = await fetch('/api/identity-ops/limits/tiers', { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return null;
    const body = (await res.json()) as RateTierView;
    return typeof body?.asOf === 'string' && body.tiers && body.costs ? body : null;
  } catch {
    return null;
  }
}

/** A whole number above 0, or null: a blank or broken field never becomes a number. */
function wholeAbove0(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function SetTierForm({ desk, onSaved }: { desk: RateTierDeskOutput; onSaved: () => Promise<void> }) {
  const [tierId, setTierId] = useState<RateTier['id']>(desk.tiers[0]!.id);
  const [burst, setBurst] = useState('');
  const [refill, setRefill] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<RefusalView | null>(null);
  const burstValue = wholeAbove0(burst);
  const refillValue = wholeAbove0(refill);
  const reasonOk = reason.trim().length >= 4 && reason.trim().length <= 500;
  const ready = burstValue !== null && refillValue !== null && reasonOk && !busy;

  async function save() {
    if (!ready || burstValue === null || refillValue === null) return;
    setBusy(true);
    setSaved(null);
    setRefusal(null);
    const reply = await postTier({ tierId, burst: burstValue, refillPerMinute: refillValue, reason: reason.trim() });
    setBusy(false);
    if (!reply.ok) return setRefusal(reply.refusal);
    setSaved(`Saved: ${TIER_LABEL[tierId]}, ${burstValue} tokens, ${refillValue} calls a minute.`);
    await onSaved();
  }

  return (
    <form
      aria-label="Set a tier"
      className="adm-callout dk-stack"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <strong>Set a tier</strong>
      <div className="adm-field">
        <label htmlFor="rt-tier">Tier</label>
        <select id="rt-tier" className="adm-input" value={tierId} onChange={(event) => setTierId(event.target.value as RateTier['id'])}>
          {desk.tiers.map((tier) => (
            <option key={tier.id} value={tier.id}>
              {TIER_LABEL[tier.id]}
            </option>
          ))}
        </select>
      </div>
      <div className="adm-field">
        <label htmlFor="rt-burst">Burst (tokens)</label>
        <input id="rt-burst" className="adm-input" inputMode="numeric" value={burst} onChange={(event) => setBurst(event.target.value)} />
      </div>
      <div className="adm-field">
        <label htmlFor="rt-refill">Refill per minute</label>
        <input
          id="rt-refill"
          className="adm-input"
          inputMode="numeric"
          value={refill}
          onChange={(event) => setRefill(event.target.value)}
        />
      </div>
      <div className="adm-field">
        <label htmlFor="rt-reason">Reason</label>
        <textarea
          id="rt-reason"
          className="adm-input"
          rows={2}
          maxLength={500}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      <p className="dk-why">
        A saved tier applies to every key on it at its next exchange. Your name is recorded with one audit entry. Sandbox stays no higher
        than base, the per-user budget no lower, and the most a key may be granted above base.
      </p>
      <div className="dk-row">
        <button type="submit" className="adm-btn" disabled={!ready}>
          {busy ? 'Saving…' : 'Save tier'}
        </button>
        {(burst !== '' && burstValue === null) || (refill !== '' && refillValue === null) ? (
          <span className="dk-muted">Burst and refill are whole numbers above 0.</span>
        ) : null}
      </div>
      <div role="status">{saved && <p>{saved}</p>}</div>
      {refusal && (
        <div className="adm-callout" role="alert" data-tone={refusal.changed === 'unknown' ? 'warn' : 'danger'}>
          <strong>{refusal.title}</strong>
          <p>{refusal.body}</p>
          <p>{refusal.next}</p>
          {refusal.code && <p className="dk-muted">Code: {refusal.code}</p>}
        </div>
      )}
    </form>
  );
}

function Failed({ title, part }: { title: string; part: Extract<RateTierView['tiers'] | RateTierView['costs'], { kind: 'failed' }> }) {
  return (
    <div className="adm-callout" data-tone={part.forbidden ? 'warn' : 'danger'} role="status">
      <strong>{title}</strong>
      <p>{part.message}</p>
      {part.code && <p className="dk-muted">Code: {part.code}</p>}
    </div>
  );
}

export function RateTiersDesk({ initial }: { initial: RateTierView | null }) {
  const [view, setView] = useState<RateTierView | null>(initial);
  const [loading, setLoading] = useState(false);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const mine = ++sequence.current;
    setLoading(true);
    const next = await readTiers();
    if (mine === sequence.current) {
      setView(next);
      setLoading(false);
    }
  }, []);
  const desk = view && view.tiers.kind === 'ok' ? view.tiers.data : null;
  const costs = view && view.costs.kind === 'ok' ? view.costs.data : null;

  return (
    <div className="dk" data-testid="rate-tiers-desk">
      <div className="dk-row">
        <button type="button" className="adm-btn" onClick={() => void refresh()} disabled={loading}>
          {loading ? 'Reading…' : 'Read the tiers again'}
        </button>
        <span className="dk-asof">
          {view ? `As of ${formatAsOf(view.asOf)} (when this console read svc-identity and svc-edge)` : 'No read yet'}
        </span>
      </div>
      {!view && <p className="dk-why">The tiers could not be read. Nothing is shown rather than a guess.</p>}

      <section aria-labelledby="rt-tiers" className="dk-stack">
        <h2 id="rt-tiers">Rate-limit tiers</h2>
        {view && view.tiers.kind === 'failed' && <Failed title="Tiers unavailable" part={view.tiers} />}
        {desk && desk.tiers.length === 0 && (
          <p className="dk-why">
            The owner has set no tiers (IDENTITY_API_RATE_LIMITS is blank), so every key call is refused with edge.limits_unset and no tier
            can be set here.
          </p>
        )}
        {desk && (
          <>
            <table className="adm-table">
              <thead>
                <tr>
                  <th scope="col">Tier</th>
                  <th scope="col">Burst (tokens)</th>
                  <th scope="col">Refill (a minute)</th>
                </tr>
              </thead>
              <tbody>
                {desk.tiers.map((tier) => (
                  <tr key={tier.id} data-tier={tier.id}>
                    <th scope="row">{TIER_LABEL[tier.id]}</th>
                    <td>{tier.burst.toLocaleString('en')}</td>
                    <td>{tier.refillPerMinute.toLocaleString('en')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="dk-muted">
              {desk.grantCeilingPerMinute === null
                ? 'The most one key may be granted is not set, so every grant is refused.'
                : `The most one key may be granted: ${desk.grantCeilingPerMinute.toLocaleString('en')} calls a minute.`}
            </p>
          </>
        )}
      </section>

      <section aria-labelledby="rt-costs" className="dk-stack">
        <h2 id="rt-costs">Cost per route</h2>
        {view && view.costs.kind === 'failed' && <Failed title="Cost table unavailable" part={view.costs} />}
        {costs && costs.costs.length === 0 && (
          <p className="dk-why">
            The owner has set no route costs (EDGE_RATE_ROUTE_COSTS is blank), so every key call is refused with edge.cost_unset.
          </p>
        )}
        {costs && (
          <table className="adm-table">
            <thead>
              <tr>
                <th scope="col">Route</th>
                <th scope="col">Cost (tokens a call)</th>
              </tr>
            </thead>
            <tbody>
              {costs.costs.map((row) => (
                <tr key={row.route}>
                  <th scope="row">
                    <code>{row.route}</code>
                  </th>
                  <td>{row.cost}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-labelledby="rt-counter" className="dk-stack">
        <h2 id="rt-counter">Counter</h2>
        <p>
          Each edge replica keeps its own count of every key&rsquo;s calls, in its own memory: two replicas each allow a key its whole
          burst, and a restart starts every key full. There is no one count for the whole fleet yet: the edge holds no datastore by design.
        </p>
      </section>

      {desk && desk.tiers.length > 0 && <SetTierForm desk={desk} onSaved={refresh} />}

      <section aria-labelledby="rt-audit" className="dk-stack">
        <h2 id="rt-audit">Tier audit</h2>
        {desk && desk.audit.length === 0 && <p className="dk-why">No tier saved here yet: every tier is the owner value.</p>}
        {desk && (
          <table className="adm-table">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Tier</th>
                <th scope="col">Burst before</th>
                <th scope="col">Refill before</th>
                <th scope="col">Burst</th>
                <th scope="col">Refill</th>
                <th scope="col">Founder</th>
                <th scope="col">Reason</th>
              </tr>
            </thead>
            <tbody>
              {desk.audit.map((entry) => (
                <tr key={entry.id} data-audit={entry.id}>
                  <th scope="row">{formatWhen(entry.at)}</th>
                  <td>{TIER_LABEL[entry.tierId]}</td>
                  <td>{entry.burstBefore.toLocaleString('en')}</td>
                  <td>{entry.refillPerMinuteBefore.toLocaleString('en')}</td>
                  <td>{entry.burst.toLocaleString('en')}</td>
                  <td>{entry.refillPerMinute.toLocaleString('en')}</td>
                  <td>
                    <code>{entry.actorId}</code>
                  </td>
                  <td>{entry.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
