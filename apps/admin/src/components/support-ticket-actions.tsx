'use client';

import { useRef, useState } from 'react';
import { useResource } from '@/lib/hooks/use-resource';
import type { SupportTicket, SupportTicketEvent } from '@intafaced/contracts';
import {
  SUPPORT_PUBLIC_NAME_MAX,
  SUPPORT_SIGNATURE_MAX,
  supportMacroUnfilled,
  type SupportMacro,
} from '@intafaced/contracts/support-macros';
import type { Part } from '@/lib/part';
import { fetchMacroApply, fetchMacros, postSupportAction, type ActionReply, type MacroApplyReply } from '@/lib/support/browser';
import type { SupportMacrosView } from '@/lib/support/types';
import {
  ESCALATION_REASONS,
  INTERNAL_NOTE_MAX,
  NOTE_MAX,
  REPLY_MAX,
  SUMMARY_MAX,
  allowedNextStatuses,
  escalateGate,
  internalNoteGate,
  noteKeyBlock,
  replyGate,
  statusGate,
  type ActionGate,
  type EscalationReason,
  type SupportActionRequest,
} from '@/lib/support/model';
import { lastSequence, newerByOthers, trailWords } from '@/lib/support/trail';
import { ActionOutcome, ConfirmStep, Failed } from './support-action-parts';

export type ActionKind = 'reply' | 'note' | 'status' | 'escalate' | 'signature';

type ComposeMode = 'reply' | 'note';

export interface ActionForm {
  readonly replyBody: string;
  readonly compose: ComposeMode;
  readonly noteBody: string;
  readonly statusNext: string;
  readonly statusNote: string;
  readonly escReason: EscalationReason;
  readonly escSummary: string;
  readonly escCited: string;
  readonly signatureDraft: string | null;
  readonly nameDraft: string | null;
}

export const emptyForm = (ticket: { status: string }): ActionForm => ({
  replyBody: '',
  compose: 'reply',
  noteBody: '',
  statusNext: allowedNextStatuses(ticket.status)[0] ?? '',
  statusNote: '',
  escReason: 'other',
  escSummary: '',
  escCited: '',
  signatureDraft: null,
  nameDraft: null,
});

function effectiveStatus(ticket: { status: string }, form: ActionForm): string {
  const next = allowedNextStatuses(ticket.status);
  return next.includes(form.statusNext as 'open') ? form.statusNext : (next[0] ?? '');
}

function citedIds(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).filter((id) => id !== ''))];
}

function buildRequest(
  kind: ActionKind,
  ticket: { id: string; status: string },
  form: ActionForm,
  expectedSequence?: number,
  sent?: number,
  signature: { readonly signature: string | null; readonly publicName: string | null; readonly revision: number } = {
    signature: null,
    publicName: null,
    revision: 0,
  },
): SupportActionRequest {
  const ticketId = ticket.id;
  if (kind === 'signature')
    return {
      action: 'signature_set',
      signature: (form.signatureDraft ?? signature.signature ?? '').trim(),
      publicName: (form.nameDraft ?? signature.publicName ?? '').trim() || null,
      expectedRevision: signature.revision,
    };
  if (kind === 'reply')
    return {
      action: 'reply',
      ticketId,
      body: form.replyBody.trim(),
      ...(expectedSequence === undefined ? {} : { expectedSequence }),
      ...(sent === undefined ? {} : { sent }),
    };
  if (kind === 'note') {
    if (expectedSequence === undefined || sent === undefined) throw new Error('An internal note needs the trail row it was written from.');
    return { action: 'note', ticketId, body: form.noteBody.trim(), expectedSequence, sent };
  }
  if (kind === 'status') {
    const note = form.statusNote.trim();
    return {
      action: 'status',
      ticketId,
      status: effectiveStatus(ticket, form) as 'open',
      ...(note ? { note } : {}),
      ...(expectedSequence === undefined ? {} : { expectedSequence }),
    };
  }
  const cited = citedIds(form.escCited);
  return {
    action: 'escalate',
    ticketId,
    reason: form.escReason,
    summary: form.escSummary.trim(),
    ...(cited.length > 0 ? { citedArticleIds: cited } : {}),
  };
}

export interface TicketActionsViewProps {
  readonly ticket: Pick<SupportTicket, 'id' | 'status'>;
  readonly form: ActionForm;
  readonly armed: ActionKind | null;
  readonly busy: boolean;
  readonly outcome: { readonly kind: ActionKind; readonly reply: ActionReply } | null;
  readonly onField: (patch: Partial<ActionForm>) => void;
  readonly onArm: (kind: ActionKind | null) => void;
  readonly onSend: () => void;
  readonly stale?: readonly SupportTicketEvent[];
  readonly notesUnread?: string | null;
  readonly trailUnread?: string | null;
  readonly onReadChanges?: () => void;
  readonly macros?: SupportMacrosView | null;
  readonly macroReply?: MacroApplyReply | null;
  readonly onMacro?: (macroId: string) => void;
  readonly onMacrosRead?: () => void;
}

const macroLabel = (m: SupportMacro) => `${m.folder === null ? m.title : `${m.folder} / ${m.title}`} (${m.shortcode})`;

function signatureBlock(signature: string | null): string {
  return signature === null ? '' : `\n\n${signature}`;
}

function draftWords(body: string, signature: string | null): string {
  const block = signatureBlock(signature);
  return block !== '' && body.endsWith(block) ? body.slice(0, body.length - block.length) : body;
}

function withMacro(body: string, text: string, signature: string | null): string {
  const words = draftWords(body, signature).trimEnd();
  const filled = words.trim() === '' ? text : `${words}\n\n${text}`;
  const block = signatureBlock(signature);
  return block !== '' && body.endsWith(block) ? `${filled}${block}` : filled;
}

function signatureOf(
  macros: SupportMacrosView | null | undefined,
): { ok: true; signature: string | null; publicName: string | null; revision: number } | { ok: false; why: string } {
  if (!macros) return { ok: false, why: 'Reading your signature first.' };
  if (macros.signature.kind !== 'ok')
    return { ok: false, why: 'Your signature could not be read, so the reply cannot be signed. Read it again first.' };
  return { ok: true, ...macros.signature.data };
}

function Gated({ gate, label, onClick }: { gate: ActionGate; label: string; onClick: () => void }) {
  return (
    <div className="dk-row">
      <button type="button" className="adm-btn" data-tone="primary" disabled={!gate.ok} onClick={onClick}>
        {label}
      </button>
      {!gate.ok && <span className="dk-why">{gate.why}</span>}
    </div>
  );
}

export function TicketActionsView(p: TicketActionsViewProps) {
  const { ticket, form } = p;
  const next = allowedNextStatuses(ticket.status);
  const signed = signatureOf(p.macros);
  const words = draftWords(form.replyBody, signed.ok ? signed.signature : null);
  const gate = replyGate(ticket, words.trim() === '' ? '' : form.replyBody, p.busy);
  const unfilled = supportMacroUnfilled(form.replyBody);
  const reply: ActionGate =
    gate.ok && p.trailUnread ? { ok: false, why: p.trailUnread } : gate.ok && !signed.ok ? { ok: false, why: signed.why } : gate;
  const signatureText = (form.signatureDraft ?? (signed.ok ? (signed.signature ?? '') : '')).trim();
  const nameText = (form.nameDraft ?? (signed.ok ? (signed.publicName ?? '') : '')).trim();
  const signatureGate: ActionGate = p.busy
    ? { ok: false, why: 'A step is already in progress.' }
    : !signed.ok
      ? { ok: false, why: signed.why }
      : signatureText === ''
        ? { ok: false, why: 'Write your signature first.' }
        : signatureText === signed.signature && nameText === (signed.publicName ?? '')
          ? { ok: false, why: 'This is already your signature and name.' }
          : { ok: true };
  const noteGate = internalNoteGate(form.noteBody, p.busy);
  const unkeyed = p.trailUnread ?? p.notesUnread ?? null;
  const note: ActionGate = noteGate.ok && unkeyed ? { ok: false, why: unkeyed } : noteGate;
  const writingNote = form.compose === 'note';
  const chosen = effectiveStatus(ticket, form);
  const status = statusGate(ticket, chosen, form.statusNote, p.busy);
  const escalate = escalateGate(ticket, form.escSummary, p.busy);
  const outcome = (kind: ActionKind) => (p.outcome?.kind === kind ? p.outcome.reply : null);
  const editing = p.armed !== null;
  return (
    <section className="dk-stack" aria-label="Ticket actions" data-testid="ticket-actions">
      <h4>Reply to the customer, or note it for the desk</h4>
      <fieldset className="dk-row" aria-label="What you are writing" disabled={p.busy || editing}>
        <label>
          <input type="radio" name="sd-compose" value="reply" checked={!writingNote} onChange={() => p.onField({ compose: 'reply' })} />{' '}
          Public reply (the customer sees it)
        </label>
        <label>
          <input type="radio" name="sd-compose" value="note" checked={writingNote} onChange={() => p.onField({ compose: 'note' })} />{' '}
          Internal note (staff only)
        </label>
      </fieldset>
      {writingNote ? (
        <>
          <p className="dk-why" data-testid="note-no-macro">
            Macros and your signature fill public replies only, so a note is written as it is.
          </p>
          <div className="adm-field" data-visibility="internal">
            <label htmlFor="sd-note">Your internal note</label>
            <textarea
              id="sd-note"
              className="adm-textarea"
              rows={4}
              maxLength={INTERNAL_NOTE_MAX}
              value={form.noteBody}
              disabled={p.busy || editing}
              onChange={(e) => p.onField({ noteBody: e.target.value })}
            />
          </div>
          {p.armed === 'note' ? (
            <ConfirmStep
              title="Add this internal note?"
              consequence="Only the desk sees it; the customer never does. It does not change the status, and a note cannot be removed."
              confirmLabel="Yes, add the note"
              busy={p.busy}
              onConfirm={p.onSend}
              onCancel={() => p.onArm(null)}
            />
          ) : (
            <Gated
              gate={editing ? { ok: false, why: 'Finish or cancel the step above first.' } : note}
              label="Review note"
              onClick={() => p.onArm('note')}
            />
          )}
        </>
      ) : (
        <>
          <MacroPicker p={p} disabled={p.busy || editing} />
          {p.macros && (p.macros.macros.kind !== 'ok' || p.macros.signature.kind !== 'ok') && (
            <button type="button" className="adm-btn" disabled={p.busy} onClick={() => p.onMacrosRead?.()}>
              Read the macros and your signature again
            </button>
          )}
          <div className="adm-field">
            <label htmlFor="sd-reply">Your reply</label>
            <textarea
              id="sd-reply"
              className="adm-textarea"
              rows={4}
              maxLength={REPLY_MAX}
              value={form.replyBody}
              disabled={p.busy || editing}
              onChange={(e) => p.onField({ replyBody: e.target.value })}
            />
          </div>
          {unfilled.length > 0 && (
            <p className="dk-why" data-testid="reply-unfilled">
              {`Fill in or remove ${unfilled.map((name) => `{{${name}}}`).join(', ')}: the desk holds no value for it on this request, and svc-support sends no reply that still holds one.`}
            </p>
          )}
          {p.armed === 'reply' ? (
            <ConfirmStep
              title="Send this reply?"
              consequence="The customer sees it on their request exactly as written above. A reply cannot be unsent."
              confirmLabel="Yes, send the reply"
              busy={p.busy}
              onConfirm={p.onSend}
              onCancel={() => p.onArm(null)}
            />
          ) : (
            <Gated
              gate={editing ? { ok: false, why: 'Finish or cancel the step above first.' } : reply}
              label="Review reply"
              onClick={() => p.onArm('reply')}
            />
          )}
        </>
      )}
      <ActionOutcome reply={outcome('reply')} testId="reply-outcome">
        <StaleChanges p={p} kind="reply" />
      </ActionOutcome>
      <ActionOutcome reply={outcome('note')} testId="note-outcome" />

      <div className="adm-field">
        <label htmlFor="sd-signature">Your signature (put into your public reply drafts only)</label>
        <textarea
          id="sd-signature"
          className="adm-textarea"
          rows={2}
          maxLength={SUPPORT_SIGNATURE_MAX}
          value={form.signatureDraft ?? (signed.ok ? (signed.signature ?? '') : '')}
          disabled={p.busy || editing || !signed.ok}
          onChange={(e) => p.onField({ signatureDraft: e.target.value })}
        />
      </div>
      <div className="adm-field">
        <label htmlFor="sd-public-name">The name customers see on your replies (blank: Support)</label>
        <input
          id="sd-public-name"
          className="adm-input"
          maxLength={SUPPORT_PUBLIC_NAME_MAX}
          autoComplete="off"
          value={form.nameDraft ?? (signed.ok ? (signed.publicName ?? '') : '')}
          disabled={p.busy || editing || !signed.ok}
          onChange={(e) => p.onField({ nameDraft: e.target.value })}
        />
      </div>
      {p.armed === 'signature' ? (
        <ConfirmStep
          title="Save this signature?"
          consequence="It goes into each new public reply draft from now on, where you can still change it. A draft you have already started and replies already sent keep the text they have."
          confirmLabel="Yes, save my signature"
          busy={p.busy}
          onConfirm={p.onSend}
          onCancel={() => p.onArm(null)}
        />
      ) : (
        <Gated
          gate={editing ? { ok: false, why: 'Finish or cancel the step above first.' } : signatureGate}
          label="Review signature"
          onClick={() => p.onArm('signature')}
        />
      )}
      <ActionOutcome reply={outcome('signature')} testId="signature-outcome" />

      <h4>Set the status</h4>
      <div className="dk-row">
        <div className="adm-field">
          <label htmlFor="sd-status">New status</label>
          <select
            id="sd-status"
            className="adm-input"
            value={chosen}
            disabled={p.busy || editing || next.length === 0}
            onChange={(e) => p.onField({ statusNext: e.target.value })}
          >
            {next.length === 0 && <option value="">None: {ticket.status} is final</option>}
            {next.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        <div className="adm-field">
          <label htmlFor="sd-status-note">
            {chosen === 'on_hold'
              ? 'Reason (required to put a request on hold, shown to the customer)'
              : 'Reason (optional, recorded in the history)'}
          </label>
          <input
            id="sd-status-note"
            className="adm-input"
            value={form.statusNote}
            maxLength={NOTE_MAX}
            autoComplete="off"
            disabled={p.busy || editing}
            onChange={(e) => p.onField({ statusNote: e.target.value })}
          />
        </div>
      </div>
      {p.armed === 'status' ? (
        <ConfirmStep
          title={`Move this ticket to ${chosen}?`}
          consequence={
            chosen === 'closed'
              ? 'Closed is final. svc-support takes no more replies, ratings or status changes on a closed ticket.'
              : 'The customer sees the new status. It is recorded in the ticket history with your name.'
          }
          confirmLabel={`Yes, set it to ${chosen}`}
          busy={p.busy}
          onConfirm={p.onSend}
          onCancel={() => p.onArm(null)}
        />
      ) : (
        <Gated
          gate={editing ? { ok: false, why: 'Finish or cancel the step above first.' } : status}
          label="Review status change"
          onClick={() => p.onArm('status')}
        />
      )}
      <ActionOutcome reply={outcome('status')} testId="status-outcome">
        <StaleChanges p={p} kind="status" />
      </ActionOutcome>

      <h4>Escalate with a case file</h4>
      <p className="dk-muted">
        svc-support reads the customer’s account state and this ticket’s comments, and files them with your summary as a case file. Nothing
        here moves money: a money request is only filed, by name.
      </p>
      <div className="adm-field">
        <label htmlFor="sd-esc-reason">Why it leaves the desk</label>
        <select
          id="sd-esc-reason"
          className="adm-input"
          value={form.escReason}
          disabled={p.busy || editing}
          onChange={(e) => p.onField({ escReason: e.target.value as EscalationReason })}
        >
          {ESCALATION_REASONS.map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>
      </div>
      <div className="adm-field">
        <label htmlFor="sd-esc-summary">What you concluded (kept in the case file; no passwords or codes)</label>
        <textarea
          id="sd-esc-summary"
          className="adm-textarea"
          rows={3}
          maxLength={SUMMARY_MAX}
          value={form.escSummary}
          disabled={p.busy || editing}
          onChange={(e) => p.onField({ escSummary: e.target.value })}
        />
      </div>
      <div className="adm-field">
        <label htmlFor="sd-esc-cited">Help articles you relied on (optional, ids separated by commas)</label>
        <input
          id="sd-esc-cited"
          className="adm-input"
          value={form.escCited}
          autoComplete="off"
          spellCheck={false}
          disabled={p.busy || editing}
          onChange={(e) => p.onField({ escCited: e.target.value })}
        />
      </div>
      {p.armed === 'escalate' ? (
        <ConfirmStep
          title="File this escalation?"
          consequence="The case file cannot be edited or withdrawn afterwards. It is recorded in the ticket history with your name."
          confirmLabel="Yes, escalate"
          busy={p.busy}
          onConfirm={p.onSend}
          onCancel={() => p.onArm(null)}
        />
      ) : (
        <Gated
          gate={editing ? { ok: false, why: 'Finish or cancel the step above first.' } : escalate}
          label="Review escalation"
          onClick={() => p.onArm('escalate')}
        />
      )}
      <ActionOutcome reply={outcome('escalate')} testId="escalate-outcome" />
    </section>
  );
}

function MacroPicker({ p, disabled }: { p: TicketActionsViewProps; disabled: boolean }) {
  if (!p.macros) return <p className="dk-muted">Reading the desk's macros.</p>;
  if (p.macros.macros.kind !== 'ok') return <Failed name="Macros" part={p.macros.macros} />;
  const list = p.macros.macros.data;
  const refused = p.macroReply && !p.macroReply.ok ? p.macroReply.refusal : null;
  return (
    <>
      <div className="adm-field">
        <label htmlFor="sd-macro">Macro</label>
        <select
          id="sd-macro"
          className="adm-input"
          value=""
          disabled={disabled || list.length === 0}
          onChange={(e) => {
            if (e.target.value !== '') p.onMacro?.(e.target.value);
          }}
        >
          <option value="">{list.length === 0 ? 'None: no macro has been written yet' : 'Fill the reply from a macro'}</option>
          {list.map((m) => (
            <option key={m.id} value={m.id}>
              {macroLabel(m)}
            </option>
          ))}
        </select>
      </div>
      {p.macroReply && !p.macroReply.ok && (
        <div className="adm-callout" role="alert" data-tone="danger" data-testid="macro-outcome" data-code={refused?.code ?? undefined}>
          <strong>{refused?.title ?? 'The macro could not be read'}</strong>
          <p>{refused?.body ?? 'The draft was not changed. Choose the macro again.'}</p>
        </div>
      )}
    </>
  );
}

function StaleChanges({ p, kind }: { p: TicketActionsViewProps; kind: ActionKind }) {
  if (p.outcome?.kind !== kind || p.outcome.reply.ok || p.outcome.reply.refusal.code !== 'support.stale_ticket') return null;
  return (
    <>
      <ol aria-label="Changes since you opened it" data-testid={`${kind}-stale-rows`}>
        {(p.stale ?? []).map((e) => (
          <li key={e.id}>{trailWords(e)}</li>
        ))}
      </ol>
      <button type="button" className="adm-btn" onClick={p.onReadChanges} disabled={p.busy}>
        I have read the changes
      </button>
    </>
  );
}

export function TicketActions({
  ticket,
  events,
  userId,
  notesRead,
  notesCapped = false,
  onDone,
}: {
  ticket: SupportTicket;
  events: Part<readonly SupportTicketEvent[]>;
  userId: string;
  notesRead: number | null;
  notesCapped?: boolean;
  onDone: () => void;
}) {
  const [form, setForm] = useState<ActionForm>(() => emptyForm(ticket));
  const rows = events.kind === 'ok' ? events.data : [];
  const [seen, setSeen] = useState<number | null>(() => (events.kind === 'ok' ? lastSequence(events.data) : null));
  const seenNow = seen ?? (events.kind === 'ok' ? lastSequence(rows) : null);
  const [armed, setArmed] = useState<ActionKind | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<TicketActionsViewProps['outcome']>(null);
  const [sent, setSent] = useState(0);
  const [noteBase, setNoteBase] = useState<number | null>(notesRead);
  const notesBefore = noteBase ?? notesRead;
  const [notesSent, setNotesSent] = useState(0);
  const [macros, setMacros] = useState<SupportMacrosView | null>(null);
  const [macroReply, setMacroReply] = useState<MacroApplyReply | null>(null);
  const [macrosRead, setMacrosRead] = useState(0);
  const lock = useRef(false);
  const signature = macros?.signature.kind === 'ok' ? macros.signature.data.signature : null;
  const drafted = useRef('');
  useResource(
    (signal) =>
      fetchMacros(signal).then((view) => {
        if (signal.aborted) return;
        setMacros(
          view ?? {
            asOf: new Date().toISOString(),
            macros: { kind: 'failed', message: 'The macros could not be read.', code: null, notBuilt: false, forbidden: false },
            signature: { kind: 'failed', message: 'Your signature could not be read.', code: null, notBuilt: false, forbidden: false },
          },
        );
        if (view?.signature.kind !== 'ok') return;
        const block = signatureBlock(view.signature.data.signature);
        const before = drafted.current;
        drafted.current = block;
        setForm((f) => (f.replyBody === '' || f.replyBody === before ? { ...f, replyBody: block } : f));
      }),
    `support-macros:${macrosRead}`,
  );

  async function applyMacro(macroId: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try {
      const reply = await fetchMacroApply(ticket.id, macroId);
      setMacroReply(reply);
      if (reply.ok) setForm((f) => ({ ...f, replyBody: withMacro(f.replyBody, reply.applied.text, signature) }));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function send() {
    if (lock.current || !armed) return;
    lock.current = true;
    setBusy(true);
    const kind = armed;
    try {
      if (seen === null && seenNow !== null) setSeen(seenNow);
      if (noteBase === null && notesRead !== null) setNoteBase(notesRead);
      const read = macros?.signature.kind === 'ok' ? macros.signature.data : undefined;
      const reply = await postSupportAction(
        buildRequest(
          kind,
          ticket,
          form,
          kind === 'escalate' || kind === 'signature' ? undefined : (seenNow ?? undefined),
          kind === 'reply' ? sent : kind === 'note' && notesBefore !== null ? notesBefore + notesSent : undefined,
          read,
        ),
      );
      setOutcome({ kind, reply });
      setArmed(null);
      if (reply.ok && kind === 'reply') setSent((n) => n + 1);
      if (reply.ok && kind === 'note') setNotesSent((n) => n + 1);
      if (reply.ok) {
        setForm((f) =>
          kind === 'reply'
            ? { ...f, replyBody: signatureBlock(signature) }
            : kind === 'note'
              ? { ...f, noteBody: '' }
              : kind === 'escalate'
                ? { ...f, escSummary: '', escCited: '' }
                : kind === 'signature'
                  ? { ...f, signatureDraft: null, nameDraft: null }
                  : { ...f, statusNote: '' },
        );
      }
      if (kind === 'signature') {
        setMacros(null);
        setMacrosRead((n) => n + 1);
      }
      onDone();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <TicketActionsView
      ticket={ticket}
      form={form}
      armed={armed}
      busy={busy}
      outcome={outcome}
      onField={(patch) => setForm((f) => ({ ...f, ...patch }))}
      onArm={(kind) => {
        if (!busy) setArmed(kind);
      }}
      onSend={() => void send()}
      macros={macros}
      macroReply={macroReply}
      onMacro={(id) => void applyMacro(id)}
      onMacrosRead={() => setMacrosRead((n) => n + 1)}
      stale={seenNow === null ? [] : newerByOthers(rows, seenNow, userId)}
      notesUnread={noteKeyBlock(notesBefore, notesCapped)}
      trailUnread={
        seenNow === null
          ? 'The ticket history could not be read, so a change by someone else cannot be checked. Read the ticket again first.'
          : null
      }
      onReadChanges={() => {
        if (events.kind !== 'ok') return;
        setSeen(lastSequence(rows));
        setOutcome(null);
      }}
    />
  );
}
