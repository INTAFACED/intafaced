import { useRef, useState } from 'react';
import { CardNote, ChipGroup, Fail, Icon, IconKey, Key, TextAreaField } from '@intafaced/ui/app';
import type { SupportAttachment } from '@intafaced/contracts/support-attachments';
import { SUPPORT_ATTACHMENT_NAME_MAX } from '@intafaced/contracts/support-attachments';
import { SUPPORT_COMMENT } from '@intafaced/contracts/support-customer-procedures';
import { useResource } from '../../shared/resource';
import { useApi, useSession } from '../session';
import { AppFailure, AppRead, type Failed } from './agents-room/app-parts';
import { paperRefusal } from './action-state';
import { usePaperMode } from './paper-context';
import { fileSizeLabel, readAttachment } from './support-attach';
import { attachLimitsView, limitsValues, precheckFile } from './support-attachments';
import { attachFile, rateRequest, readAttachLimits, readRating, readTicketFiles } from './support-calls';
import { deskCopy } from './support-desk-copy';
import { canReply, RATING_NOTE_MAX, RATING_SCORES, replyReopens } from './support-desk';
import { plainSupportResult, type RefusalKey } from './support-refusal';
import type { Ticket } from './support-schemas';

export const FILES_PAGE = 100;
const FILE_JUDGED: readonly (string | undefined)[] = ['support.attachment_scan_refused', 'support.attachment_scan_unknown'];

type Picked = { key: string; file: File };
type Problem = { name: string; key: RefusalKey | 'attachEmpty' | 'attachUnreadable' };

const fileName = (name: string): string => name.replace(/[\p{C}/\\]/gu, '').slice(-SUPPORT_ATTACHMENT_NAME_MAX);

export function SupportReply({
  ticket,
  rating,
  onSent,
  onFiles,
  onFollowUp,
}: {
  ticket: Ticket;
  rating: boolean;
  onSent: () => void;
  onFiles: (rows: SupportAttachment[] | null) => void;
  onFollowUp: () => void;
}) {
  const copy = deskCopy.useCopy();
  const api = useApi(),
    { userId } = useSession();
  const paper = usePaperMode();
  const id = ticket.id;
  const input = useRef<HTMLInputElement>(null);
  const [words, setWords] = useState(''),
    [picked, setPicked] = useState<readonly Picked[]>([]),
    [problem, setProblem] = useState<Problem | null>(null),
    [failure, setFailure] = useState<Failed | null>(null),
    [busy, setBusy] = useState(false),
    [reopening, setReopening] = useState(false);
  const limits = useResource((signal) => readAttachLimits(api, signal), `support-attach-limits:${userId}`);
  const view = limits.resource.status === 'ready' ? attachLimitsView(limits.resource.data) : null;

  if (!canReply(ticket.status) || (replyReopens(ticket.status) && !reopening))
    return (
      <div className="app-composer">
        <div className="app-composer__bar">
          <p>{copy.t(canReply(ticket.status) ? 'replyReopens' : 'closedNote')}</p>
          <Key variant="grey" onClick={canReply(ticket.status) ? () => setReopening(true) : onFollowUp}>
            {copy.t('askFollowUp')}
          </Key>
        </div>
      </div>
    );

  const pick = (files: readonly File[]) => {
    setFailure(null);
    setProblem(null);
    for (const file of files) {
      const refused = file.size === 0 ? 'attachEmpty' : precheckFile(view, { contentType: file.type, byteLength: file.size });
      if (refused) {
        setProblem({ name: file.name, key: refused });
        continue;
      }
      const key = `${file.lastModified}:${file.size}:${file.name}`;
      setPicked((now) => (now.some((row) => row.key === key) ? now : [...now, { key, file }]));
    }
  };

  async function sendFiles(): Promise<boolean> {
    const stop = new AbortController();
    const poll = setInterval(() => {
      void readTicketFiles(api, id, userId, FILES_PAGE, stop.signal).then((got) => {
        if (!stop.signal.aborted && got.ok) onFiles(got.data);
      });
    }, 500);
    let sent = true;
    try {
      for (const { key, file } of picked) {
        const read = await readAttachment(file);
        if (!read.ok) {
          const why = { empty: 'attachEmpty', tooLarge: 'refuseAttachLarge', unreadable: 'attachUnreadable' } as const;
          setProblem({ name: file.name, key: why[read.reason] });
          sent = false;
          continue;
        }
        const result = await attachFile(api, {
          ticketId: id,
          userId,
          name: fileName(file.name),
          contentType: read.contentType,
          bodyBase64: read.bodyBase64,
          byteLength: read.byteLength,
          clientRequestId: `attach:${id}:${key}`.slice(0, 200),
        });
        if (!result.ok) {
          setFailure(result);
          sent = false;
        }
        if (result.ok || FILE_JUDGED.includes(result.code)) setPicked((now) => now.filter((row) => row.key !== key));
      }
    } finally {
      clearInterval(poll);
      stop.abort();
    }
    return sent;
  }

  async function send() {
    const body = words.trim();
    if (busy || (!body && picked.length === 0)) return;
    setProblem(null);
    if (paper) return setFailure(paperRefusal());
    setFailure(null);
    setBusy(true);
    try {
      if (body) {
        const result = plainSupportResult(
          await api.call(
            SUPPORT_COMMENT,
            { ticketId: id, body, clientRequestId: `reply:${id}:${ticket.updatedAt}` },
            { accept: (row) => row.ticketId === id && row.authorId === userId && row.authorRole === 'user' && row.body === body },
          ),
          { 'support.idempotency_conflict': 'refuseReplyChanged' },
        );
        if (!result.ok) return setFailure(result);
        setWords('');
        onSent();
      }
      if (picked.length > 0) {
        const sent = await sendFiles();
        onFiles(null);
        onSent();
        if (!sent) return;
      }
      setReopening(false);
    } finally {
      setBusy(false);
    }
  }

  const off = view?.kind === 'off';
  const held = busy || (!words.trim() && picked.length === 0);
  return (
    <div className="app-composer">
      <TextAreaField
        label={copy.t('replyLabel')}
        lang="und"
        value={words}
        onChange={(event) => setWords(event.target.value)}
        readOnly={busy}
        autoFocus={reopening}
        maxLength={10_000}
        rows={3}
      />
      {picked.length > 0 && (
        <ul className="app-files" aria-label={copy.t('attachPicked')}>
          {picked.map(({ key, file }) => (
            <li key={key}>
              <button
                type="button"
                className="app-file"
                aria-label={copy.t('attachRemove', { name: file.name })}
                aria-disabled={busy || undefined}
                onClick={() => !busy && setPicked((now) => now.filter((row) => row.key !== key))}
              >
                <Icon name="clip" small />
                <span className="app-file__name" lang="und">
                  {file.name}
                </span>
                <span className="app-t2" lang="zxx">
                  {fileSizeLabel(file.size)}
                </span>
                <Icon name="close" small />
              </button>
            </li>
          ))}
        </ul>
      )}
      {problem && <Fail name={copy.t(problem.key)} sub={<span lang="und">{problem.name}</span>} />}
      {failure && <AppFailure result={failure} />}
      <div className="app-composer__bar">
        <input
          ref={input}
          type="file"
          multiple
          hidden
          aria-label={copy.t('attachFileLabel')}
          disabled={busy || off}
          accept={view?.kind === 'ready' ? view.types.join(',') : undefined}
          onChange={(event) => {
            pick([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
        <IconKey icon="clip" label={copy.t('attachLabel')} off={busy || off} onPress={() => input.current?.click()} />
        {limits.resource.status !== 'loading' && (
          <p className={view?.kind === 'ready' ? 'app-only-l' : undefined} data-testid="attach-limits">
            {view?.kind === 'ready'
              ? copy.t('attachLimitsLine', limitsValues(view))
              : copy.t(off ? 'attachLimitsOff' : 'attachLimitsUnread')}
          </p>
        )}
        <Key variant={held || rating ? 'grey' : 'lime'} aria-disabled={held || undefined} onClick={() => void send()}>
          {copy.t(busy ? 'sendingReply' : 'sendReply')}
        </Key>
      </div>
    </div>
  );
}

export function useSupportRating(ticket: Ticket) {
  const api = useApi(),
    { userId } = useSession();
  return useResource((signal) => readRating(api, ticket.id, userId, signal), `support-rating:${userId}:${ticket.id}`);
}

export function SupportRate({
  ticket,
  rating,
  onRated,
}: {
  ticket: Ticket;
  rating: ReturnType<typeof useSupportRating>;
  onRated: () => void;
}) {
  const copy = deskCopy.useCopy();
  const api = useApi(),
    { userId } = useSession();
  const paper = usePaperMode();
  const [score, setScore] = useState<string | null>(null),
    [note, setNote] = useState(''),
    [failure, setFailure] = useState<Failed | null>(null),
    [busy, setBusy] = useState(false);
  const held = busy || score === null;
  const send = async () => {
    if (held) return;
    if (paper) return setFailure(paperRefusal());
    setFailure(null);
    setBusy(true);
    const result = await rateRequest(api, {
      ticketId: ticket.id,
      userId,
      score: Number(score),
      note,
      clientRequestId: `rate:${ticket.id}`,
    });
    setBusy(false);
    if (!result.ok) return setFailure(result);
    rating.reload();
    onRated();
  };
  return (
    <div className="app-rate" data-testid="support-rate">
      <AppRead resource={rating.resource} retry={rating.reload} rows={1}>
        {(stored) =>
          stored ? (
            <div role="status">
              <CardNote icon="check" quiet name={copy.t('rateDone', { score: stored.score })} sub={copy.t('rateDoneNext')} />
            </div>
          ) : (
            <>
              <p className="app-rate__name" data-testid="support-rate-ask">
                {copy.t(ticket.status === 'closed' ? 'rateAskClosed' : 'rateAsk')}
              </p>
              <ChipGroup
                label={copy.t('rateScoreLabel')}
                options={RATING_SCORES.map((value) => ({ id: String(value), label: String(value) }))}
                chosen={score}
                onChoose={setScore}
              />
              <TextAreaField
                label={copy.t('rateNoteLabel')}
                lang="und"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                maxLength={RATING_NOTE_MAX}
                rows={3}
              />
              {failure && <AppFailure result={failure} />}
              <div className="app-composer__bar">
                <p className="app-label app-t2">{copy.t('rateOnce')}</p>
                <Key variant={held ? 'grey' : 'lime'} aria-disabled={held || undefined} onClick={() => void send()}>
                  {copy.t('rateConfirm')}
                </Key>
              </div>
            </>
          )
        }
      </AppRead>
    </div>
  );
}
