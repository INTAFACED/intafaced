'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { postConsoleChange, type ConsoleChangeReply } from '@/lib/console-announcements/browser';
import './desk.css';

export interface IncidentField {
  readonly name: string;
  readonly label: string;
  readonly kind: 'text' | 'textarea' | 'select' | 'checkbox';
  readonly options?: readonly { readonly value: string; readonly label: string }[];
}

const newKey = (action: string) => `console:incident:${action}:${crypto.randomUUID()}`;

export function IncidentForm({
  action,
  fields,
  fixed = {},
  submit,
  testId,
  onDeclared,
}: {
  action: 'declare' | 'note' | 'invite' | 'task' | 'resolve';
  fields: readonly IncidentField[];
  fixed?: Readonly<Record<string, string>>;
  submit: string;
  testId: string;
  onDeclared?: boolean;
}) {
  const router = useRouter();
  const [key, setKey] = useState(() => newKey(action));
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [reply, setReply] = useState<ConsoleChangeReply | null>(null);
  const [busy, setBusy] = useState(false);

  async function send() {
    setBusy(true);
    const body: Record<string, unknown> = { action, requestKey: key, ...fixed };
    for (const f of fields) {
      const v = values[f.name];
      if (f.kind === 'checkbox') body[f.name] = v === true;
      else if (typeof v === 'string' && v.trim() !== '') body[f.name] = v.trim();
    }
    const r = await postConsoleChange('/api/incidents', body);
    setReply(r);
    setBusy(false);
    if (r.ok || r.changed === 'no') setKey(newKey(action));
    if (r.ok) setValues({});
    const id = r.ok ? (r.answer.detail as { incident?: { id?: string } } | undefined)?.incident?.id : undefined;
    if (onDeclared && typeof id === 'string') router.push(`/incidents/${id}`);
    else router.refresh();
  }

  return (
    <form
      className="dk-stack"
      data-testid={testId}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      {fields.map((f) => (
        <label key={f.name} className="dk-stack">
          {f.kind !== 'checkbox' && <span>{f.label}</span>}
          {f.kind === 'text' && (
            <input
              className="adm-input"
              name={f.name}
              aria-label={f.label}
              value={String(values[f.name] ?? '')}
              onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
            />
          )}
          {f.kind === 'textarea' && (
            <textarea
              className="adm-input"
              name={f.name}
              aria-label={f.label}
              value={String(values[f.name] ?? '')}
              onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
            />
          )}
          {f.kind === 'select' && (
            <select
              className="adm-input"
              name={f.name}
              aria-label={f.label}
              value={String(values[f.name] ?? '')}
              onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
            >
              {(f.options ?? []).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
          {f.kind === 'checkbox' && (
            <span>
              <input
                type="checkbox"
                name={f.name}
                aria-label={f.label}
                checked={values[f.name] === true}
                onChange={(e) => setValues({ ...values, [f.name]: e.target.checked })}
              />{' '}
              {f.label}
            </span>
          )}
        </label>
      ))}
      <div className="dk-row">
        <button type="submit" className="adm-btn" disabled={busy}>
          {submit}
        </button>
      </div>
      {reply && (
        <p
          className="dk-why"
          role={reply.ok ? 'status' : 'alert'}
          data-testid="incident-outcome"
          data-code={reply.ok ? 'ok' : (reply.code ?? '')}
          data-changed={reply.ok ? 'yes' : reply.changed}
        >
          {reply.ok ? 'Done. The page shows what svc-ops stored.' : `${reply.title}. ${reply.body} ${reply.next}`}
          {!reply.ok && reply.code ? ` (${reply.code})` : ''}
        </p>
      )}
    </form>
  );
}
