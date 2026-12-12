import { useState, type ReactNode } from 'react';
import { Door, Fail, FileChip, Icon, PersonMark, StatusWord, type IconName } from '@intafaced/ui/app';
import type { SupportAttachment } from '@intafaced/contracts/support-attachments';
import type { SupportComment, SupportTicketEvent } from '@intafaced/contracts/support';
import type { SupportMyLinkedRecord } from '@intafaced/contracts/support-customer-procedures';
import { usePreferences, type Preferences } from '../../shared/preferences';
import { dayIn } from '../../shared/time';
import { marketCoin, marketName, num } from '../../data';
import { useApi } from '../session';
import { SCAN_STATE_KEY, canDownload, fileTypeLabel, saveBase64 } from './support-attachments';
import { downloadFile } from './support-calls';
import { deskCopy } from './support-desk-copy';
import type { Ticket } from './support-schemas';
import { clockOf, whenWords } from './support-when';

type Said = { kind: 'said'; key: string; at: string; by: string | null; words: string | null; files: SupportAttachment[] };
type Noted = { kind: 'noted'; key: string; at: string; words: (time: string) => string };
type Entry = Said | Noted;
export type SupportNames = ReadonlyMap<string, string>;

const ASSIGNED_TO = /^assign:([0-9a-f-]{36})$/i;

function notedOf(event: SupportTicketEvent, names: SupportNames): Noted | null {
  const { t } = deskCopy;
  const line = (words: Noted['words']): Noted => ({ kind: 'noted', key: event.id, at: event.occurredAt, words });
  if (event.kind === 'assigned' && event.note !== 'unclaim') {
    const name = names.get(ASSIGNED_TO.exec(event.note ?? '')?.[1] ?? event.actorId);
    return line((time) => (name ? t('linePickedUpBy', { name, time }) : t('linePickedUp', { time })));
  }
  if (event.kind === 'status_changed' && event.toStatus === 'resolved') {
    const name = names.get(event.actorId);
    return line((time) => (name ? t('lineSolvedBy', { name, time }) : t('lineSolved', { time })));
  }
  if (event.kind === 'status_changed' && event.toStatus === 'closed') return line((time) => t('lineClosed', { time }));
  return null;
}

function entriesOf(
  ticket: Ticket,
  comments: readonly SupportComment[],
  events: readonly SupportTicketEvent[],
  files: readonly SupportAttachment[],
  names: SupportNames,
): Entry[] {
  const said = (key: string, at: string, by: string | null, words: string | null, sent: SupportAttachment[] = []): Said => ({
    kind: 'said',
    key,
    at,
    by,
    words,
    files: sent,
  });
  const parts: Entry[] = [
    said(ticket.id, ticket.createdAt, null, ticket.body),
    ...comments.map((row) => said(row.id, row.createdAt, row.authorRole === 'user' ? null : row.authorId, row.body)),
    ...events.flatMap((event) => notedOf(event, names) ?? []),
    ...files.map((file) => said(file.id, file.createdAt, file.uploadedBy, null, [file])),
  ];
  parts.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const out: Entry[] = [];
  for (const part of parts) {
    const before = out.at(-1);
    if (part.kind === 'said' && part.words === null && before?.kind === 'said' && before.by === part.by) before.files.push(...part.files);
    else out.push(part);
  }
  return out;
}

function SentFile({ file }: { file: SupportAttachment }) {
  const copy = deskCopy.useCopy();
  const api = useApi();
  const [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const name = file.name ?? fileTypeLabel(file.contentType);
  const download = async () => {
    setBusy(true);
    setFailed(false);
    const got = await downloadFile(api, file.id);
    if (!got.ok || !saveBase64(got.data.bodyBase64, file.id)) setFailed(true);
    setBusy(false);
  };
  return (
    <>
      <FileChip
        name={name}
        label={copy.t('attachDownload', { name })}
        off={busy}
        onPress={canDownload(file.scanState) ? () => void download() : undefined}
      >
        <span data-scan-state={file.scanState}>
          <StatusWord tone={file.scanState === 'clean' ? 'done' : file.scanState === 'scanning' ? 'live' : 'plain'}>
            {copy.t(SCAN_STATE_KEY[file.scanState])}
          </StatusWord>
        </span>
      </FileChip>
      {failed && <Fail name={copy.t('attachDownloadFailed')} />}
    </>
  );
}

const timeBeside = (at: string, before: string, zone: Preferences['timeZone']): string =>
  dayIn(at, zone) === dayIn(before, zone) ? clockOf(at, zone) : whenWords(at, zone);

const RECORD_ICON = { deposit: 'deposit', withdrawal: 'withdraw', order: 'trade' } as const satisfies Record<string, IconName>;
const RECORD_NAME = { deposit: 'recordDeposit', withdrawal: 'recordWithdrawal', order: 'recordOrder' } as const;
const RECORD_STATE = {
  done: 'recordDone',
  part_done: 'recordPartDone',
  open: 'recordOpen',
  stopped: 'recordStopped',
  failed: 'recordFailed',
  unknown: 'recordUnknown',
} as const;

function LinkedRecord({ record, article, openedAt }: { record: SupportMyLinkedRecord; article: string | null; openedAt: string }) {
  const copy = deskCopy.useCopy();
  const { timeZone } = usePreferences();
  const { facts, kind } = record;
  const order = facts !== null && kind === 'order';
  const state = facts ? (kind !== 'order' && facts.state === 'open' ? 'recordOnItsWay' : RECORD_STATE[facts.state]) : null;
  return (
    <li className="app-linked" data-testid="support-linked-record" data-kind={kind} data-state={facts?.state ?? 'unread'}>
      <span className="app-linked__lead" aria-hidden="true">
        <Icon name={RECORD_ICON[kind]} small />
      </span>
      <span className="app-linked__main">
        <span className="app-linked__name">
          {order && facts.side
            ? copy.t(facts.side === 'buy' ? 'recordBuy' : 'recordSell', { market: marketName(facts.asset) })
            : copy.t(RECORD_NAME[kind])}
        </span>
        <span>
          {facts
            ? [
                `${num.coin(facts.amount)} ${order ? marketCoin(facts.asset) : facts.asset}`,
                facts.at && timeBeside(facts.at, openedAt, timeZone),
              ]
                .filter(Boolean)
                .join(' · ')
            : copy.t('recordUnread')}
        </span>
      </span>
      {facts?.state === 'done' && article ? (
        <Door href={article}>{copy.t('recordArticle')}</Door>
      ) : (
        state && (
          <StatusWord tone={facts?.state === 'done' ? 'done' : facts?.state === 'open' ? 'live' : 'plain'}>{copy.t(state)}</StatusWord>
        )
      )}
    </li>
  );
}

export function SupportThread({
  ticket,
  comments,
  events,
  files,
  records,
  names,
  article,
  more,
}: {
  ticket: Ticket;
  comments: readonly SupportComment[];
  events: readonly SupportTicketEvent[];
  files: readonly SupportAttachment[];
  records: readonly SupportMyLinkedRecord[];
  names: SupportNames;
  article: string | null;
  more: ReactNode;
}) {
  const copy = deskCopy.useCopy();
  const { timeZone } = usePreferences();
  const entries = entriesOf(ticket, comments, events, files, names);
  const last = entries.at(-1);
  return (
    <ul className="app-thread" aria-label={copy.t('conversation')}>
      {records.map((record) => (
        <LinkedRecord key={`${record.kind}:${record.recordId}`} record={record} article={article} openedAt={ticket.createdAt} />
      ))}
      {entries.map((entry, index) => {
        const time = timeBeside(entry.at, entries[index - 1]?.at ?? ticket.createdAt, timeZone);
        if (entry.kind === 'noted')
          return (
            <li key={entry.key} className="app-sysline">
              {entry.words(time)}
            </li>
          );
        const name = entry.by === null ? null : names.get(entry.by);
        const who = entry.by === null ? copy.t('fromYou') : name ? copy.t('fromNamed', { name }) : copy.t('fromTeam');
        return (
          <li
            key={entry.key}
            className={entry.by === null ? 'app-msg app-msg--me' : 'app-msg'}
            data-author={entry.by === null ? 'you' : 'team'}
          >
            <span className="app-msg__who">
              {entry.by !== null && <PersonMark name={name ?? who} />}
              <span>
                <b>{who}</b> · <time dateTime={entry.at}>{time}</time>
              </span>
            </span>
            {entry.words !== null && (
              <div className="app-msg__bubble" lang="und">
                {entry.words.split(/\n{2,}/).map((part, at) => (
                  <p key={at}>{part}</p>
                ))}
              </div>
            )}
            {entry.files.length > 0 && (
              <ul className="app-files" data-testid="attach-files">
                {entry.files.map((file) => (
                  <li key={file.id}>
                    <SentFile file={file} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
      {last?.kind === 'said' && last.by === null && last.files.some((file) => file.scanState === 'scanning') && (
        <li className="app-sysline" role="status">
          {copy.t(last.words === null ? 'lineFileChecking' : 'lineSentChecking')}
        </li>
      )}
      {ticket.status === 'open' && comments.length === 0 && !entries.some((entry) => entry.kind === 'noted') && (
        <li className="app-sysline">{copy.t('lineWaiting')}</li>
      )}
      {more}
    </ul>
  );
}
