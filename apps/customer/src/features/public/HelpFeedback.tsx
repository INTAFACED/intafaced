import { useRef, useState } from 'react';
import type { ApiResult } from '../../shared/api';
import { CardNote, Choice, Door, Key, TextAreaField } from '@intafaced/ui/app';
import { safeReturnTo } from '../../app/navigation';
import { useSession } from '../session';
import { FailureNote, sendArticleFeedback, supportRequestHref } from '../more';
import { helpFeedbackCopy as copy } from './help-feedback-copy';

type Vote = { helpful: boolean; ticketId?: string; earlier?: true };
type Draft = { comment: string; asRequest: boolean; missing: boolean };

export function HelpFeedback({ articleId, version }: { articleId: string; version: number }) {
  const { t } = copy.useCopy();
  const { api, userId, session } = useSession();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const [done, setDone] = useState<{ vote: Vote; askedRequest: boolean } | null>(null);
  const sending = useRef(false);
  async function send(helpful: boolean, comment = '', asRequest = false) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setFailure(null);
    const clientRequestId = `kb-vote:${articleId}:${version}`;
    try {
      const result = await sendArticleFeedback(api, {
        articleId,
        userId,
        helpful,
        clientRequestId,
        ...(comment ? { comment } : {}),
        ...(asRequest ? { openRequest: true } : {}),
      });
      if (!result.ok) return setFailure(result);
      const earlier = Boolean(result.data.earlier) || result.data.helpful !== helpful || (asRequest && !result.data.ticketId);
      setDone({ vote: { ...result.data, ...(earlier ? { earlier: true } : {}) }, askedRequest: asRequest });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  if (done) {
    const { vote, askedRequest } = done;
    const opened = Boolean(vote.ticketId) && askedRequest && !vote.earlier;
    const lost = Boolean(vote.earlier) && askedRequest && !vote.ticketId;
    return (
      <section className="app-vote" aria-label={t('question')} data-testid="help-feedback">
        <div role="status" data-testid="help-feedback-done">
          <CardNote
            quiet
            icon="check"
            name={t(vote.earlier ? 'earlier' : opened ? 'storedRequest' : 'stored')}
            sub={t(lost ? 'requestNotSent' : vote.earlier ? 'earlierNote' : opened ? 'storedRequestNote' : 'storedNote')}
          />
          {vote.ticketId ? (
            <Door href={supportRequestHref(vote.ticketId)}>{t('openRequest')}</Door>
          ) : lost ? (
            <Door href="/support">{t('openDesk')}</Door>
          ) : null}
        </div>
      </section>
    );
  }
  return (
    <section className="app-vote" aria-label={t('question')} data-testid="help-feedback" aria-busy={busy || undefined}>
      <div className="app-vote__q">
        <p className="app-vote__name">{t('question')}</p>
        {session ? (
          <>
            <Key variant="grey" disabled={busy} aria-pressed={false} onClick={() => void send(true)}>
              {t('yes')}
            </Key>
            <Key
              variant="grey"
              disabled={busy}
              aria-pressed={draft !== null}
              onClick={() => {
                setFailure(null);
                setDraft(draft ? null : { comment: '', asRequest: false, missing: false });
              }}
            >
              {t('no')}
            </Key>
          </>
        ) : (
          <Key variant="grey" href={`/login?redirect=${encodeURIComponent(safeReturnTo(location.pathname + location.search))}`}>
            {t('signIn')}
          </Key>
        )}
      </div>
      {draft && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const comment = draft.comment.trim();
            if (draft.asRequest && !comment) return setDraft({ ...draft, missing: true });
            void send(false, comment, draft.asRequest);
          }}
        >
          <TextAreaField
            label={t('commentLabel')}
            value={draft.comment}
            maxLength={2000}
            rows={3}
            bad={draft.missing}
            aria-invalid={draft.missing}
            hint={draft.missing ? t('requestNeedsComment') : undefined}
            readOnly={busy}
            onChange={(event) => setDraft({ ...draft, comment: event.target.value, missing: false })}
          />
          <Choice checked={draft.asRequest} disabled={busy} onChange={(asRequest) => setDraft({ ...draft, asRequest, missing: false })}>
            {t('sendAsRequest')}
          </Choice>
          <div className="app-vote__q">
            <p className="app-label app-t2">{draft.asRequest ? t('requestNames') : t('oneVote')}</p>
            <Key variant="lime" type="submit" disabled={busy}>
              {t(busy ? 'sending' : 'send')}
            </Key>
          </div>
        </form>
      )}
      {failure && <FailureNote result={failure} />}
    </section>
  );
}
