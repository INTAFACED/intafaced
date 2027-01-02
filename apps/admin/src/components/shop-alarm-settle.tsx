'use client';

import { useId, useState } from 'react';
import { REASON_MAX, REASON_MIN } from '@/lib/approval-fields';
import { founderMutationHeaders } from '@/lib/founder-browser';
import { rowText } from '@/lib/ops-desk/actions-model';
import type { Row } from '@/lib/ops-desk/types';
import './desk.css';

const COPY = {
  settle: {
    heading: 'Is this sorted out?',
    what: 'The phones stop ringing for it. No money moves. Your name and reason stay with it.',
    ask: 'How it was sorted out',
    press: 'Settled',
  },
  answer: {
    heading: 'Did the partner give it back?',
    what: 'Look in the partner’s own statement first. This counts once and can’t be taken back. If it did, the customer gets these dollars now, unless they have them already. If it didn’t, the shop can give it back again.',
    ask: 'Where you looked, and what stands there',
    press: 'It gave it back',
  },
  open: {
    heading: 'Not sorted out after all?',
    what: 'It becomes an alarm again and the phones ring for it. What was said before stays.',
    ask: 'Why it isn’t sorted out',
    press: 'Not settled after all',
  },
} as const;

async function post(body: Record<string, unknown>): Promise<string | null> {
  try {
    const headers = await founderMutationHeaders();
    const res = await fetch('/api/bank-ops/shop-alarm', { method: 'POST', headers, body: JSON.stringify(body) });
    const said = (await res.json()) as { ok?: boolean; message?: string };
    return said.ok === true ? null : (said.message ?? 'The console refused this. Nothing was changed.');
  } catch {
    return 'The answer was lost. Refresh to see what stands there now. Pressing again does no harm.';
  }
}

/** Somebody here ends it, or can take that back. Every other alarm ends by itself. */
export const rowCanBeSettled = (row: Row): boolean => ['settle', 'open', 'answer'].includes(rowText(row, 'ends') ?? '');

/** One person says that an alarm is sorted out, or that it isn't after all. Pressed twice, the first word counts. */
export function ShopAlarmSettle({ row, onChanged }: { row: Row; onChanged: () => void }) {
  const uid = useId();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ends = rowText(row, 'ends');
  if (ends !== 'settle' && ends !== 'open' && ends !== 'answer') return null;
  const copy = COPY[ends];
  const ready = reason.trim().length >= REASON_MIN;
  const send = async (gave = true) => {
    setBusy(true);
    const wrong = await post({ id: row.id, settled: ends !== 'open', ...(ends === 'answer' ? { gave } : {}), reason: reason.trim() });
    setBusy(false);
    setProblem(wrong);
    if (wrong === null) setReason('');
    onChanged();
  };
  return (
    <form
      className="dk-stack"
      data-testid="shop-alarm-settle"
      aria-label={copy.heading}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !busy) void send();
      }}
    >
      <h4>{copy.heading}</h4>
      <p className="dk-muted">{copy.what}</p>
      <div className="adm-field">
        <label htmlFor={`${uid}reason`}>
          {copy.ask} ({REASON_MIN} to {REASON_MAX} characters)
        </label>
        <textarea
          id={`${uid}reason`}
          className="adm-textarea dk-typed"
          rows={2}
          value={reason}
          maxLength={REASON_MAX}
          disabled={busy}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
      <div className="dk-row">
        <button type="submit" className="adm-btn dk-thumb" data-tone="primary" disabled={!ready || busy}>
          {busy ? 'Sending…' : copy.press}
        </button>
        {ends === 'answer' && (
          <button type="button" className="adm-btn dk-thumb" disabled={!ready || busy} onClick={() => void send(false)}>
            It never did
          </button>
        )}
      </div>
      {problem && (
        <p className="dk-why" role="alert">
          {problem}
        </p>
      )}
    </form>
  );
}
