'use client';

import { displayCell } from '@/lib/ops-desk/model';
import { ownServerFailureText, type OwnFetch } from '@/lib/ops-desk/own-server';
import { formatAsOf } from '@/lib/as-of';
import './desk.css';

export function RecordView({ result }: { result: OwnFetch }) {
  if (!result.ok) {
    return (
      <p className="dk-why" role="alert" data-testid="transfer-unreached">
        {ownServerFailureText(result, 'transfer')}
      </p>
    );
  }
  const { outcome } = result;
  const { part } = outcome;
  if (part.kind === 'failed') {
    return (
      <div
        className="adm-callout"
        data-tone={part.forbidden || part.notBuilt ? 'warn' : 'danger'}
        role="status"
        data-testid="transfer-failed"
      >
        <strong>Could not load the transfer record</strong>
        <p className="dk-muted">As of {formatAsOf(outcome.asOf)}.</p>
        <p>{part.message}</p>
        {part.code && <p className="dk-muted">Code: {part.code}</p>}
        <p className="dk-muted">Nothing is shown here rather than a guess.</p>
      </div>
    );
  }
  if (part.data.shape !== 'record') return null;
  return (
    <div className="dk-stack" data-testid="transfer-record">
      <p className="dk-asof">As of {formatAsOf(outcome.asOf)} (when this console read svc-bank)</p>
      <dl className="dk-kv">
        {part.data.cells.map((c) => (
          <div key={c.key} className="dk-kv-row">
            <dt>{c.label}</dt>
            <dd className={c.kind === 'text' && c.label.toLowerCase().includes('id') ? 'dk-packet' : undefined}>{displayCell(c)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
