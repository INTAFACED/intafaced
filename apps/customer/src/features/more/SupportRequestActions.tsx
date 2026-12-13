import { useId, useRef, useState, type ReactNode } from 'react';
import { ChooseField, Fail, FileField, Key, Panel, TextAreaField } from '@intafaced/ui/app';
import { useResource, type Resource } from '../../shared/resource';
import { useApi, useSession } from '../session';
import { KitDetails, type KitAction } from './volt-action';
import { KitRead } from './volt-parts';
import { deskCopy } from './support-desk-copy';
import { RATING_NOTE_MAX, RATING_SCORES, requestActionStates, showRatePrompt, ticketReference, type ActionReason } from './support-desk';
import { fileSizeLabel, readAttachment } from './support-attach';
import { attachFile, closeRequest, downloadFile, rateRequest, readAttachLimits, readRating, readTicketFiles } from './support-calls';
import {
  SCAN_STATE_KEY,
  attachLimitsView,
  canDownload,
  fileOriginKey,
  limitsValues,
  precheckFile,
  saveBase64,
} from './support-attachments';
import type { Ticket } from './support-schemas';
import type { SupportRating } from '@intafaced/contracts/support-customer-procedures';

const SCORE_KEY = {
  5: 'rateScoreOption5',
  4: 'rateScoreOption4',
  3: 'rateScoreOption3',
  2: 'rateScoreOption2',
  1: 'rateScoreOption1',
} as const;
const REASON_KEY = {
  closeAlreadyClosed: 'closeAlreadyClosed',
  rateNotYet: 'rateNotYet',
  attachClosed: 'attachClosed',
} as const satisfies Partial<Record<ActionReason, 'closeAlreadyClosed' | 'rateNotYet' | 'attachClosed'>>;
type State = ReturnType<typeof requestActionStates>[keyof ReturnType<typeof requestActionStates>];
function line(state: State, help: 'closeHelp' | 'rateHelp' | 'attachHelp'): string {
  if (state.available) return deskCopy.t(help);
  const key = REASON_KEY[state.reason as keyof typeof REASON_KEY];
  return key ? deskCopy.t(key) : deskCopy.t(help);
}

export function SupportRequestActions({ ticket, action, onChanged }: { ticket: Ticket; action: KitAction; onChanged: () => void }) {
  const copy = deskCopy.useCopy();
  const api = useApi(),
    { userId } = useSession();
  const id = ticket.id;
  const rating = useResource((signal) => readRating(api, id, userId, signal), `support-rating:${userId}:${id}`);
  const rated = rating.resource.status === 'ready' ? rating.resource.data !== null : false;
  const states = requestActionStates(ticket.status, rated);
  const base = useId();
  return (
    <Panel title={copy.t('actionsHeading')}>
      <div className="app-panel__body">
        {showRatePrompt(ticket.status, rating.resource.status === 'ready', rated) ? (
          <>
            <p data-testid="support-solved-thanks">{copy.t('solvedThanks')}</p>
            <p data-testid="support-rate-ask">{copy.t('rateAsk')}</p>
          </>
        ) : null}
        <ul className="app-reqacts">
          <li>
            <CloseControl ticket={ticket} action={action} state={states.close} describedBy={`${base}-close`} onChanged={onChanged} />
          </li>
          <li>
            <RateControl
              ticket={ticket}
              action={action}
              state={states.rate}
              describedBy={`${base}-rate`}
              rating={rating}
              onChanged={() => {
                rating.reload();
                onChanged();
              }}
            />
          </li>
          <li>
            <AttachControl ticket={ticket} action={action} state={states.attach} describedBy={`${base}-attach`} />
          </li>
        </ul>
      </div>
    </Panel>
  );
}

type ControlProps = {
  ticket: Ticket;
  action: KitAction;
  state: State;
  describedBy: string;
};

function Reason({ id, children }: { id: string; children: string }) {
  return (
    <small id={id} className="app-field__hint">
      {children}
    </small>
  );
}

function CloseControl({ ticket, action, state, describedBy, onChanged }: ControlProps & { onChanged: () => void }) {
  const copy = deskCopy.useCopy();
  const api = useApi(),
    { userId } = useSession();
  const id = ticket.id;
  return (
    <>
      <Key
        variant="grey"
        disabled={!state.available}
        aria-disabled={action.disabled || undefined}
        aria-describedby={describedBy}
        onClick={() => {
          if (action.disabled) return;
          const clientRequestId = `close:${crypto.randomUUID()}`;
          action.stage({
            title: () => deskCopy.t('closeTitle'),
            reference: id,
            confirm: () => deskCopy.t('closeConfirm'),
            success: () => deskCopy.t('closeDone'),
            content: () => (
              <KitDetails
                items={[
                  [deskCopy.t('reference'), <span lang="zxx">{ticketReference(id)}</span>],
                  [deskCopy.t('subjectField'), <span lang="und">{ticket.subject}</span>],
                ]}
              />
            ),
            run: () => closeRequest(api, { ticketId: id, userId, clientRequestId }),
            done: onChanged,
          });
        }}
      >
        {copy.t('closeLabel')}
      </Key>
      <Reason id={describedBy}>{line(state, 'closeHelp')}</Reason>
    </>
  );
}

function RateControl({
  ticket,
  action,
  state,
  describedBy,
  rating,
  onChanged,
}: ControlProps & { rating: { resource: Resource<SupportRating | null>; reload: () => void }; onChanged: () => void }) {
  const copy = deskCopy.useCopy();
  const api = useApi(),
    { userId } = useSession();
  const id = ticket.id;
  const [score, setScore] = useState('5'),
    [note, setNote] = useState('');
  const existing = rating.resource.status === 'ready' ? rating.resource.data : null;
  if (existing)
    return (
      <>
        <p role="status" id={describedBy}>
          {copy.t('rateDone', { score: existing.score })}
        </p>
        <p className="app-field__hint">{copy.t('rateDoneNext')}</p>
      </>
    );
  return (
    <div className="app-fields">
      <>
        <ChooseField
          label={copy.t('rateScoreLabel')}
          value={score}
          onChange={setScore}
          options={RATING_SCORES.map((value) => ({ value: String(value), label: copy.t(SCORE_KEY[value]) }))}
        />
        <TextAreaField
          label={copy.t('rateNoteLabel')}
          lang="und"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          maxLength={RATING_NOTE_MAX}
          rows={3}
          hint={copy.t('rateNoteHint')}
        />
        <Key
          variant="grey"
          disabled={!state.available}
          aria-disabled={action.disabled || undefined}
          aria-describedby={describedBy}
          onClick={() => {
            if (action.disabled) return;
            const clientRequestId = `rate:${crypto.randomUUID()}`;
            const sent = { score: Number(score), note: note.trim() };
            action.stage({
              title: () => deskCopy.t('rateTitle'),
              reference: id,
              confirm: () => deskCopy.t('rateConfirm'),
              success: () => deskCopy.t('rateSent'),
              content: () => (
                <KitDetails
                  items={[
                    [deskCopy.t('reference'), <span lang="zxx">{ticketReference(id)}</span>],
                    [deskCopy.t('rateScoreRow'), <span lang="zxx">{sent.score} / 5</span>],
                    ...(sent.note ? ([[deskCopy.t('rateNoteRow'), <span lang="und">{sent.note}</span>]] as [string, ReactNode][]) : []),
                  ]}
                />
              ),
              run: () => rateRequest(api, { ticketId: id, userId, score: sent.score, note: sent.note, clientRequestId }),
              done: () => {
                setNote('');
                onChanged();
              },
            });
          }}
        >
          {copy.t('reviewRate')}
        </Key>
        <Reason id={describedBy}>{line(state, 'rateHelp')}</Reason>
      </>
    </div>
  );
}

const FILES_PAGE = 100;
type FileRows = Extract<Awaited<ReturnType<typeof readTicketFiles>>, { ok: true }>['data'];

function AttachControl({ ticket, action, state, describedBy }: ControlProps) {
  const copy = deskCopy.useCopy();
  const api = useApi(),
    { userId } = useSession();
  const id = ticket.id;
  const input = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<
      'attachNoFile' | 'attachEmpty' | 'attachUnreadable' | 'refuseAttachLarge' | 'refuseAttachType' | 'attachDownloadFailed' | null
    >(null),
    [busyFile, setBusyFile] = useState<string | null>(null);
  const [live, setLive] = useState<Resource<FileRows> | null>(null);
  const limits = useResource((signal) => readAttachLimits(api, signal), `support-attach-limits:${userId}`);
  const files = useResource((signal) => readTicketFiles(api, id, userId, FILES_PAGE, signal), `support-files:${userId}:${id}`);
  const view = limits.resource.status === 'ready' ? attachLimitsView(limits.resource.data) : null;
  const off = view?.kind === 'off';
  return (
    <>
      <FileField
        label={copy.t('attachFileLabel')}
        ref={input}
        disabled={!state.available || action.disabled || off}
        onChange={() => setProblem(null)}
      />
      <Key
        variant="grey"
        disabled={!state.available || off}
        aria-disabled={action.disabled || undefined}
        aria-describedby={describedBy}
        onClick={async () => {
          if (action.disabled) return;
          const file = input.current?.files?.[0];
          if (!file) return setProblem('attachNoFile');
          const read = await readAttachment(file);
          if (!read.ok)
            return setProblem(
              read.reason === 'empty' ? 'attachEmpty' : read.reason === 'tooLarge' ? 'refuseAttachLarge' : 'attachUnreadable',
            );
          const refused = precheckFile(view, read);
          if (refused) return setProblem(refused as 'refuseAttachLarge' | 'refuseAttachType');
          setProblem(null);
          const clientRequestId = `attach:${crypto.randomUUID()}`;
          action.stage({
            title: () => deskCopy.t('attachTitle'),
            reference: id,
            confirm: () => deskCopy.t('attachConfirm'),
            success: () => deskCopy.t('attachDone'),
            content: () => (
              <KitDetails
                items={[
                  [deskCopy.t('reference'), <span lang="zxx">{ticketReference(id)}</span>],
                  [deskCopy.t('attachRowType'), <span lang="zxx">{read.contentType}</span>],
                  [deskCopy.t('attachRowSize'), <span lang="zxx">{fileSizeLabel(read.byteLength)}</span>],
                ]}
              />
            ),
            run: async () => {
              const stop = new AbortController();
              const poll = setInterval(() => {
                void readTicketFiles(api, id, userId, FILES_PAGE, stop.signal).then((got) => {
                  if (!stop.signal.aborted && got.ok) setLive({ status: 'ready', data: got.data });
                });
              }, 500);
              try {
                return await attachFile(api, { ticketId: id, userId, ...read, clientRequestId });
              } finally {
                clearInterval(poll);
                stop.abort();
                setLive(null);
              }
            },
            done: () => {
              if (input.current) input.current.value = '';
              files.reload();
            },
          });
        }}
      >
        {copy.t('reviewAttach')}
      </Key>
      <Reason id={describedBy}>{line(state, 'attachHelp')}</Reason>
      {limits.resource.status === 'ready' && view ? (
        <p className="app-field__hint" data-testid="attach-limits">
          {view.kind === 'ready' ? copy.t('attachLimitsLine', limitsValues(view)) : copy.t('attachLimitsOff')}
        </p>
      ) : limits.resource.status === 'failed' ? (
        <p className="app-field__hint" data-testid="attach-limits">
          {copy.t('attachLimitsUnread')}
        </p>
      ) : null}
      {problem && <Fail name={copy.t(problem)} />}
      <div className="app-reqfiles">
        <small className="app-field__hint">{copy.t('attachFilesHeading')}</small>
        <KitRead resource={live ?? files.resource} retry={files.reload}>
          {(rows) =>
            rows.length === 0 ? (
              <p className="app-field__hint">{copy.t('attachNoFiles')}</p>
            ) : (
              <ul data-testid="attach-files">
                {rows.map((row) => (
                  <li key={row.id}>
                    <span lang="zxx">{copy.t('attachedRow', { type: row.contentType, size: fileSizeLabel(row.byteLength) })}</span> ·{' '}
                    <span data-scan-state={row.scanState}>{copy.t(SCAN_STATE_KEY[row.scanState])}</span>
                    {fileOriginKey(row.uploadedBy) && (
                      <>
                        {' '}
                        · <span data-testid="attach-from-support">{copy.t('attachFromSupport')}</span>
                      </>
                    )}
                    {canDownload(row.scanState) && (
                      <>
                        {' '}
                        <Key
                          variant="quiet"
                          aria-disabled={busyFile !== null || undefined}
                          onClick={async () => {
                            if (busyFile !== null) return;
                            setBusyFile(row.id);
                            setProblem(null);
                            const got = await downloadFile(api, row.id);
                            if (!got.ok || !saveBase64(got.data.bodyBase64, row.id)) setProblem('attachDownloadFailed');
                            setBusyFile(null);
                          }}
                        >
                          {copy.t('attachDownload')}
                        </Key>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )
          }
        </KitRead>
        <Key variant="quiet" onClick={files.reload}>
          {copy.t('refresh')}
        </Key>
      </div>
    </>
  );
}
