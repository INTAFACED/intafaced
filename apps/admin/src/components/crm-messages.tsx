'use client';
import { useCallback, useRef, useState } from 'react';
import { useResource } from '@/lib/hooks/use-resource';
import type { CrmOpportunity, crmMessagePageSchema, crmQueueMessageReceiptSchema, crmMessageSchema } from '@intafaced/contracts';
import { crmJson, crmWrite, workflowUrl, crmDate as date, crmLabel as label, type PendingCrmWrite } from '@/lib/crm-browser';
import { founderName, type FounderOwner } from './founder-names';
import { kindLabel } from './crm-workflows';
import { Callout } from './crm-callout';
import { submitProps } from '@/lib/crm-form-state';
type Page = (typeof crmMessagePageSchema)['_output'];
type Receipt = (typeof crmQueueMessageReceiptSchema)['_output'];
type Message = (typeof crmMessageSchema)['_output'];
export const statusText: Record<Message['status'], string> = {
  pending: 'Saved, not emailed yet',
  unconfigured: 'Saved, but email sending is not set up yet',
  accepted: 'Handed to the email service. We cannot confirm it arrived',
  failed: 'Sending failed',
  unresolved: 'Unclear whether it was sent. It will not be resent automatically',
};
/** A sent or queued message as a founder reads it. The text is founder-only and null once it is no longer stored. */
export function MessageItem({ message, owners }: { message: Message; owners: FounderOwner[] }) {
  return (
    <li>
      <strong>{kindLabel(message.kind)}</strong>
      <small>{statusText[message.status]}</small>
      <small>
        {founderName(owners, message.actorUserId)} · saved {date(message.createdAt)}
      </small>
      {message.staffText && <p className="adm-message-text">{message.staffText}</p>}
      {message.notification?.code && <p className="adm-subtle">{label(message.notification.code.replace('guest.', ''))}</p>}
      {message.notification?.acceptedAt && (
        <p className="adm-subtle">
          Handed to the email service {date(message.notification.acceptedAt)}. This does not confirm that the person received or read it.
        </p>
      )}
    </li>
  );
}
export function CrmMessages({
  csrf,
  opportunity,
  expectedRevision,
  staleDraft = false,
  originalRecipient,
  owners,
  onSaved,
  onDraftChange,
  initialDraft,
  onDraftValues,
}: {
  csrf: string;
  opportunity: CrmOpportunity;
  /** The revision the console's form is based on (see crm-base-revision); defaults to the record's own. */
  expectedRevision?: number;
  /** The form is based on an older version, so queueing will be refused: the button stays neutral. */
  staleDraft?: boolean;
  originalRecipient: { name: string; email: string };
  owners: FounderOwner[];
  onSaved: () => Promise<boolean>;
  onDraftChange: (dirty: boolean) => void;
  /** Text kept from before the session ended, put back when the form opens. The confirmation tick is never restored. */
  initialDraft?: { kind: string; staffText: string; reason: string };
  /** Reports the typed fields, so the workspace can keep them if the session ends. */
  onDraftValues?: (values: { kind: string; staffText: string; reason: string }) => void;
}) {
  const [page, setPage] = useState<Page | null>(null),
    [cursor, setCursor] = useState<string>(),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false);
  const [kind, setKind] = useState(initialDraft?.kind ?? 'information_request'),
    [staffText, setStaffText] = useState(initialDraft?.staffText ?? ''),
    [reason, setReason] = useState(initialDraft?.reason ?? ''),
    [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const pending = useRef(new Map<string, PendingCrmWrite>()),
    generation = useRef(0);
  const [startOpen] = useState(Boolean(initialDraft?.staffText || initialDraft?.reason));
  const report = (next: Partial<{ kind: string; staffText: string; reason: string }>) =>
    onDraftValues?.({ kind, staffText, reason, ...next });
  const refresh = useCallback(async () => {
    const current = ++generation.current;
    setLoading(true);
    try {
      const value = await crmJson<Page>(workflowUrl('listMessages', { opportunityId: opportunity.id, limit: 20, cursor }));
      if (current === generation.current) setPage(value);
      return true;
    } catch (failure) {
      if (current === generation.current) setError(failure instanceof Error ? failure.message : 'Message outcomes unavailable.');
      return false;
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [opportunity.id, cursor]);
  useResource(
    (signal) => {
      signal.addEventListener('abort', () => generation.current++);
      return refresh();
    },
    `crm-messages:${opportunity.id}:${cursor ?? ''}`,
  );
  async function queue() {
    setBusy(true);
    setError('');
    setNotice('');
    let saved: Receipt | null = null;
    try {
      saved = await crmWrite<Receipt>(csrf, pending.current, 'queueMessage', {
        opportunityId: opportunity.id,
        expectedRevision: expectedRevision ?? opportunity.revision,
        kind,
        staffText,
        reason,
      });
      setStaffText('');
      setReason('');
      report({ staffText: '', reason: '' });
      setConfirmed(false);
      onDraftChange(false);
      const recordFresh = await onSaved(),
        messagesFresh = await refresh();
      setNotice(
        `Message saved. Status: ${statusText[saved.message.status]}.${recordFresh && messagesFresh ? '' : ' Refresh to load the latest records.'}`,
      );
    } catch (failure) {
      if (saved) setNotice(`Message saved. Status: ${statusText[saved.message.status]}. Refresh to load the latest records.`);
      else setError(failure instanceof Error ? failure.message : 'Could not confirm the queue request.');
    } finally {
      setBusy(false);
    }
  }
  const inviteAllowed = opportunity.audience === 'investor' && ['qualified', 'diligence', 'terms'].includes(opportunity.stage);
  return (
    <section className="adm-enquiry-messages">
      <h3>Messages</h3>
      <p className="adm-subtle">
        Messages go to the original submission address: {originalRecipient.name} · {originalRecipient.email}. Merging duplicate contacts
        does not change who receives them.
      </p>
      {error && (
        <Callout tone="danger" role="alert">
          {error}
        </Callout>
      )}
      {notice && (
        <Callout role="status" icon="check">
          {notice}
        </Callout>
      )}
      <ul className="adm-history">
        {page?.items.map((message) => (
          <MessageItem key={message.id} message={message} owners={owners} />
        ))}
      </ul>
      {!loading && page?.items.length === 0 && <p className="adm-subtle">No messages yet.</p>}
      <div className="adm-pagination">
        <button
          type="button"
          disabled={loading || busy}
          onClick={() => {
            setError('');
            void refresh();
          }}
        >
          Refresh message outcomes
        </button>
        {page?.nextCursor && (
          <button type="button" disabled={loading || busy} onClick={() => setCursor(page.nextCursor ?? undefined)}>
            Next message page
          </button>
        )}
        {cursor && (
          <button type="button" disabled={loading || busy} onClick={() => setCursor(undefined)}>
            First message page
          </button>
        )}
      </div>
      <details open={startOpen || undefined}>
        <summary>Queue an enquiry message</summary>
        <form
          className="adm-form"
          onSubmit={(event) => {
            event.preventDefault();
            void queue();
          }}
        >
          <label>
            Message purpose
            <select
              aria-label="Message purpose"
              value={kind}
              onChange={(event) => {
                setKind(event.target.value);
                report({ kind: event.target.value });
              }}
            >
              <option value="information_request">Request information</option>
              <option value="follow_up">Follow up</option>
              <option value="call_invitation" disabled={!inviteAllowed}>
                Invite to a call
              </option>
            </select>
          </label>
          {!inviteAllowed && (
            <p className="adm-subtle">Call invitations become available after an investor enquiry is reviewed and qualified.</p>
          )}
          <label>
            Message text
            <textarea
              aria-label="Message text"
              required
              maxLength={2000}
              value={staffText}
              onChange={(event) => {
                setStaffText(event.target.value);
                report({ staffText: event.target.value });
                onDraftChange(Boolean(event.target.value || reason || confirmed));
              }}
            />
          </label>
          <label>
            Message reason
            <input
              aria-label="Message reason"
              required
              maxLength={500}
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
                report({ reason: event.target.value });
                onDraftChange(Boolean(staffText || event.target.value || confirmed));
              }}
            />
          </label>
          <label className="adm-check">
            <input
              required
              type="checkbox"
              checked={confirmed}
              onChange={(event) => {
                setConfirmed(event.target.checked);
                onDraftChange(Boolean(staffText || reason || event.target.checked));
              }}
            />
            Queue this transactional message for the original enquiry address shown above.
          </label>
          <p className="adm-subtle">
            "Saved" and "handed to the email service" are different things. If we cannot tell whether a message was sent, it stays there for
            you to review; it is never resent automatically.
          </p>
          <button
            type="submit"
            {...submitProps({
              disabled: busy || !confirmed || opportunity.stage === 'closed' || (kind === 'call_invitation' && !inviteAllowed),
              changed: Boolean(staffText.trim() || reason.trim() || confirmed),
              refused: staleDraft,
            })}
          >
            Queue message
          </button>
        </form>
      </details>
    </section>
  );
}
