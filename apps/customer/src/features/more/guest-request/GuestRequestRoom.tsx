// volt-room: /support/guest/request
import { useRef, useState, type FormEvent } from 'react';
import { SUPPORT_GUEST_REPLY } from '@intafaced/contracts/support-guest-reply-procedures';
import { SUPPORT_GUEST_THREAD } from '@intafaced/contracts/support-guest-thread-procedures';
import { SUPPORT_GUEST_REQUEST_PATH } from '@intafaced/contracts/support-guest';
import { Button, Field, Tag } from '@intafaced/ui/lit';
import { ReadingTemplate, ServiceOffNotice, TextAreaField } from '@intafaced/ui/lit/templates';
import { useDataEnv } from '../../../data/hooks';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import type { ApiResult } from '../../../shared/api';
import { serviceOffCopy } from '../../../shared/service-off';
import { held, useResource } from '../../../shared/resource';
import { canReply, customerStatus } from '../support-desk';
import { deskCopy } from '../support-desk-copy';
import { guestCopy } from '../support-guest-copy';
import { guestRefusalWords, keptToken, refusalCode } from '../support-guest';
import { supportRefusalKey, type RefusalKey } from '../support-refusal';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type Thread = ProcedureOutput<typeof SUPPORT_GUEST_THREAD>;
type GuestT = ReturnType<typeof guestCopy.useCopy>['t'];
/** What the last send said: sent, a failure whose outcome is unknown (the same key may be sent again), or a refusal in words. */
type ReplyNote = { kind: 'replySent' } | { kind: 'replyFailed' } | { kind: 'refused'; key: RefusalKey; code: string | null };

/** The reply's own refusals that read differently from the desk's other actions. */
const REPLY_REFUSALS: Readonly<Record<string, RefusalKey>> = {
  'support.comment.terminal': 'refuseReplyClosed',
  'support.idempotency_conflict': 'refuseReplyChanged',
};
const LINK_DEAD = new Set(['support.guest_link_invalid', 'support.guest_link_expired']);

/** Whose turn a request is, as the desk says it, with a tag's tone: waiting on you reads accent, solved reads up. */
const STATUS_KEY = { awaiting_reply: 'customerAwaiting', open: 'customerOpen', solved: 'customerSolved' } as const;
const STATUS_TONE = { awaiting_reply: 'accent', open: 'neutral', solved: 'up' } as const;

function RequestStatus({ row }: { row: Thread['ticket'] }) {
  const copy = deskCopy.useCopy();
  const shown = customerStatus(row);
  return <Tag tone={STATUS_TONE[shown]}>{copy.t(STATUS_KEY[shown])}</Tag>;
}

/** The plain sentence for a refusal of the guest path; every code is also shown as it is. */
function GuestRefusal({ refusal, t, onRetry }: { refusal: Refusal; t: GuestT; onRetry: () => void }) {
  const off = serviceOffCopy.useCopy();
  const words = guestRefusalWords(refusal, 'readFailed');
  if (words.kind === 'not-connected')
    return (
      <div role="alert" data-testid="support-guest-not-connected" className="lt-stack">
        <ServiceOffNotice
          code="vendor.email"
          sentence={off.t('sentence', { action: t('verifyAction'), dependency: off.t('vendor.email') })}
        />
        <p className="lt-hint">{t('pendingBody')}</p>
      </div>
    );
  const sentence = words.key === 'unset' ? t('unset', { setting: words.setting }) : t(words.key);
  return (
    <div role="alert" className="lt-stack" data-testid="support-guest-refusal" data-code={words.code ?? undefined}>
      <p>
        {sentence} {words.code ? <small lang="zxx">{words.code}</small> : null}
      </p>
      {words.kind === 'failed' && words.retry ? (
        <div className="lt-actions">
          <Button onClick={onRetry} data-testid="support-guest-retry">
            {t('retry')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * /support/guest/request (SP-tickets-01), on the reading template: a guest's own request, opened by the emailed link,
 * with its thread and a reply box. A dead or missing link says so and points back at the form.
 */
export function GuestRequestRoom() {
  const copy = deskCopy.useCopy();
  const { t } = guestCopy.useCopy();
  const { api } = useDataEnv();
  // Kept for this tab only, so a reload still opens the request while the address bar holds no token.
  const [access] = useState(() => keptToken('access', 'support-guest-access'));
  const [thread, setThread] = useState<Thread | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<ReplyNote | null>(null);
  const replyKey = useRef(`guest-reply:${crypto.randomUUID()}`);

  const read = useResource(
    (signal) =>
      access
        ? api.call(SUPPORT_GUEST_THREAD, { access, limit: 100 }).then((answer) => {
            if (!signal.aborted) {
              if (answer.ok) setThread(answer.data);
              else setRefusal(answer);
            }
            return answer;
          })
        : held<Thread>(),
    'support-guest-thread',
  );

  function retry() {
    setRefusal(null);
    read.reload();
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    if (busy || !reply.trim()) return;
    setBusy(true);
    setNote(null);
    const answer = await api.call(SUPPORT_GUEST_REPLY, { access, body: reply.trim(), clientRequestId: replyKey.current });
    setBusy(false);
    if (answer.ok) {
      replyKey.current = `guest-reply:${crypto.randomUUID()}`;
      setReply('');
      setNote({ kind: 'replySent' });
      read.reload();
      return;
    }
    const refused = refusalCode(answer);
    // A link that died while the page was open says so the way opening it would.
    if (refused && LINK_DEAD.has(refused)) {
      setRefusal(answer);
      return;
    }
    // Only an outcome the app could not confirm keeps "Try again": the same key is sent again, so it can never double.
    const key = supportRefusalKey(answer, REPLY_REFUSALS);
    if (!key) {
      setNote({ kind: 'replyFailed' });
      return;
    }
    // A refusal wrote nothing, so the next send is a new reply with its own key.
    replyKey.current = `guest-reply:${crypto.randomUUID()}`;
    setNote({ kind: 'refused', key, code: refused });
    // A request closed while the page was open is read again, so the reply box gives way to the closed note.
    if (key === 'refuseReplyClosed') read.reload();
  }

  const noteLine = note ? (
    <p
      role={note.kind === 'replySent' ? 'status' : 'alert'}
      data-testid="support-guest-reply-note"
      data-code={note.kind === 'refused' ? (note.code ?? undefined) : undefined}
    >
      {note.kind === 'refused' ? copy.t(note.key) : t(note.kind)}
    </p>
  ) : null;

  const code = refusal ? refusalCode(refusal) : null;
  if (!access || (code && LINK_DEAD.has(code)))
    return (
      <div data-testid="support-guest-request">
        <ReadingTemplate
          title={code === 'support.guest_link_expired' ? t('expiredTitle') : t('invalidTitle')}
          state={{ kind: 'ready' }}
          body={
            <div className="lt-stack">
              <div className="lt-refusal" role="alert" data-testid="support-guest-link-dead" data-code={code ?? undefined}>
                <p className="lt-refusal-body">{code === 'support.guest_link_expired' ? t('expiredBody') : t('invalidBody')}</p>
                {code ? (
                  <small className="lt-ref" lang="zxx">
                    {code}
                  </small>
                ) : null}
              </div>
              <p>
                <a className="lt-link" href="/support/new" data-testid="support-guest-back">
                  {t('backToForm')}
                </a>
              </p>
            </div>
          }
        />
      </div>
    );
  return (
    <div data-testid="support-guest-request">
      <ReadingTemplate
        title={thread?.ticket.subject ?? t('requestTitle')}
        state={{ kind: 'ready' }}
        meta={<p className="lt-hint">{t('verifyEyebrow')}</p>}
        body={
          <div className="lt-stack">
            <p role="note" data-testid="support-guest-not-a-sign-in">
              {t('notASignIn')}
            </p>
            {refusal ? (
              <GuestRefusal refusal={refusal} t={t} onRetry={retry} />
            ) : !thread ? (
              <p role="status">{t('loading')}</p>
            ) : (
              <>
                <p data-testid="support-guest-ticket" data-ticket-id={thread.ticket.id}>
                  {t('status')}: <RequestStatus row={thread.ticket} />
                </p>
                <Field
                  label={t('keepLink')}
                  readOnly
                  lang="zxx"
                  value={`${location.origin}${SUPPORT_GUEST_REQUEST_PATH}#access=${access}`}
                  data-testid="support-guest-keep-link"
                />
                <ol data-testid="support-guest-thread">
                  <li lang="und">
                    <strong>{t('you')}</strong> {thread.ticket.body}
                  </li>
                  {thread.comments.map((comment) => (
                    <li key={comment.id} lang="und" data-author={comment.authorRole}>
                      <strong>{comment.authorRole === 'user' ? t('you') : t('team')}</strong> {comment.body}
                    </li>
                  ))}
                </ol>
                {thread.comments.length === 0 ? <p className="lt-hint">{t('noReplies')}</p> : null}
                {canReply(thread.ticket.status) ? (
                  <form className="lt-stack" onSubmit={(event) => void send(event)}>
                    <TextAreaField
                      label={t('replyField')}
                      lang="und"
                      value={reply}
                      onChange={setReply}
                      maxLength={10000}
                      rows={4}
                      hint={copy.t('characters', { count: reply.length, max: 10000 })}
                    />
                    <div className="lt-actions">
                      <Button type="submit" tone="primary" disabled={busy || !reply.trim()}>
                        {t('replySend')}
                      </Button>
                    </div>
                    {noteLine}
                  </form>
                ) : (
                  <>
                    <p className="lt-hint" data-testid="support-guest-closed">
                      {copy.t('closedNote')}
                    </p>
                    {noteLine}
                  </>
                )}
              </>
            )}
          </div>
        }
      />
    </div>
  );
}
