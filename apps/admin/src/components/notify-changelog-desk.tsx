'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { Chip } from '@/components/chip';
import './desk.css';
import { formatAsOf, formatWhen } from '@/lib/as-of';
import { ApprovalActions, noticeTarget, type Submit } from '@/components/notify-approval-actions';
import { postNotifyChange } from '@/lib/notify/incidents-browser';
import { approvalFor, type IncidentDeskReply, type PublishApproval } from '@/lib/notify/incidents-model';
import { fetchChangelogDesk } from '@/lib/notify/changelog-browser';
import { AREAS, AREA_LABEL, checkChangelogDraft, type ChangelogDeskView, type ChangelogEntry } from '@/lib/notify/changelog-model';

/**
 * DEVELOPER CHANGELOG DESK (DV-versioning-02, J-developer-18 #4).
 *
 * Write a changelog entry under its area, breaking or not, with the day it takes effect; ask for the approval its
 * publish spends, approve another founder's request, publish. A published entry is on /developers/changelog under its
 * area, and a breaking one with a release date is on /developers/changelog/upcoming until that day. A release date is
 * never filled in for the founder: left blank, the entry reads "date not set" and is not upcoming.
 */

function Outcome({ reply }: { reply: IncidentDeskReply | null }) {
  if (!reply) return null;
  if (reply.ok)
    return (
      <div className="adm-callout" role="status" data-tone="ok" data-testid="changelog-desk-outcome">
        <strong>Done: {reply.what}</strong>
      </div>
    );
  return (
    <div
      className="adm-callout"
      role="alert"
      data-tone={reply.changed === 'unknown' ? 'warn' : 'danger'}
      data-testid="changelog-desk-outcome"
      data-code={reply.code ?? ''}
    >
      <strong>{reply.title}</strong>
      <p>{reply.body}</p>
      <p className="dk-muted">{reply.next}</p>
      {reply.code && <p className="dk-muted">Code: {reply.code}</p>}
    </div>
  );
}

function Failed({ title, message }: { title: string; message: string }) {
  return (
    <div className="adm-callout" data-tone="danger" role="status">
      <strong>{title}</strong>
      <p>{message}</p>
    </div>
  );
}

function DraftForm({ basis, busy, onSubmit }: { basis: string | null; busy: boolean; onSubmit: Submit }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [area, setArea] = useState('');
  const [breaking, setBreaking] = useState(false);
  const [releaseOn, setReleaseOn] = useState('');
  const [migrationNote, setMigrationNote] = useState('');
  const input = {
    title,
    body,
    area,
    breaking,
    releaseOn: releaseOn === '' ? null : releaseOn,
    migrationNote: migrationNote === '' ? null : migrationNote,
  };
  const check = checkChangelogDraft(input);
  const touched = title !== '' || body !== '' || area !== '' || migrationNote !== '';
  return (
    <section className="dk-stack" aria-labelledby="changelog-draft" data-testid="changelog-draft">
      <h2 id="changelog-draft">Write a changelog entry</h2>
      <div className="adm-field">
        <label htmlFor="changelog-title">Title</label>
        <input
          id="changelog-title"
          className="adm-input"
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
          disabled={busy}
        />
      </div>
      <div className="adm-field">
        <label htmlFor="changelog-body">What changes</label>
        <textarea
          id="changelog-body"
          className="adm-input"
          rows={4}
          value={body}
          maxLength={8000}
          onChange={(e) => setBody(e.target.value)}
          disabled={busy}
        />
      </div>
      <div className="adm-field">
        <label htmlFor="changelog-area">Area</label>
        <select id="changelog-area" className="adm-input" value={area} onChange={(e) => setArea(e.target.value)} disabled={busy}>
          <option value="">Choose an area</option>
          {AREAS.map((a) => (
            <option key={a} value={a}>
              {AREA_LABEL[a]}
            </option>
          ))}
        </select>
      </div>
      <div className="adm-field">
        <label htmlFor="changelog-breaking">
          <input
            id="changelog-breaking"
            type="checkbox"
            checked={breaking}
            onChange={(e) => setBreaking(e.target.checked)}
            disabled={busy}
          />{' '}
          Breaking: callers must change their code
        </label>
      </div>
      <div className="adm-field">
        <label htmlFor="changelog-release">Release date (UTC, blank: not set)</label>
        <input
          id="changelog-release"
          className="adm-input"
          type="date"
          value={releaseOn}
          onChange={(e) => setReleaseOn(e.target.value)}
          disabled={busy}
        />
      </div>
      <div className="adm-field">
        <label htmlFor="changelog-migration">Migration note</label>
        <textarea
          id="changelog-migration"
          className="adm-input"
          rows={3}
          value={migrationNote}
          maxLength={4000}
          onChange={(e) => setMigrationNote(e.target.value)}
          disabled={busy}
        />
      </div>
      {!check.ok && touched && <p className="dk-why">{check.why}</p>}
      <div className="dk-row">
        <button type="button" className="adm-btn" onClick={() => onSubmit({ op: 'draft', basis, ...input })} disabled={busy || !check.ok}>
          Save draft
        </button>
        <span className="dk-muted">Nothing is public until a second founder approves and it is published.</span>
      </div>
    </section>
  );
}

function EntryCard({
  entry,
  approval,
  me,
  busy,
  onSubmit,
}: {
  entry: ChangelogEntry;
  approval: PublishApproval | null;
  me: string;
  busy: boolean;
  onSubmit: Submit;
}) {
  return (
    <article
      className="dk-stack"
      data-testid="changelog-entry"
      data-notice-id={entry.id}
      data-status={entry.status}
      data-breaking={entry.breaking ? 'true' : 'false'}
    >
      <h3>
        {entry.title}{' '}
        <Chip tone={entry.status === 'published' ? 'live' : 'neutral'}>{entry.status === 'published' ? 'Published' : 'Draft'}</Chip>
      </h3>
      <p>{entry.body}</p>
      <p className="dk-muted" data-testid="changelog-filing">
        {entry.area ? AREA_LABEL[entry.area] : 'Area not set'}
        {entry.breaking ? ' · Breaking' : ''}. In effect {entry.releaseOn ?? 'date not set'}.
        {entry.publishedAt ? ` Published ${formatWhen(entry.publishedAt)}.` : ''}
        {entry.authorId === me ? ' Written by you.' : ''}
      </p>
      {entry.migrationNote && <p className="dk-muted">Migration: {entry.migrationNote}</p>}
      {entry.status === 'draft' && (
        <ApprovalActions
          target={noticeTarget(entry.id, 'changelog-approval')}
          approval={approval}
          me={me}
          busy={busy}
          onSubmit={onSubmit}
        />
      )}
    </article>
  );
}

export function NotifyChangelogDesk({ initial }: { initial: ChangelogDeskView }) {
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<IncidentDeskReply | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  // Approvals this founder approved on this visit: identity lists a decided approval to its requester only.
  const [decided, setDecided] = useState<readonly PublishApproval[]>([]);
  const [draftKey, setDraftKey] = useState(0);

  const reread = useCallback(async (): Promise<boolean> => {
    const next = await fetchChangelogDesk();
    setLoadFailed(next === null);
    if (next) setView(next);
    return next !== null;
  }, []);

  const refresh = useCallback(async () => {
    setBusy(true);
    setReply(null);
    await reread();
    setBusy(false);
  }, [reread]);

  const submit = useCallback(
    async (body: Record<string, unknown>) => {
      setBusy(true);
      const result = await postNotifyChange('/api/notify-changelog', body);
      setReply(result);
      if (result.ok && result.approval) {
        const approval = result.approval;
        setDecided((list) => [...list.filter((a) => a.approvalId !== approval.approvalId), approval]);
      }
      const fresh = await reread();
      if (fresh && body.op === 'draft' && result.ok) setDraftKey((k) => k + 1);
      setBusy(false);
    },
    [reread],
  );

  const onSubmit: Submit = (b) => void submit(b);
  const listed = view.approvals.kind === 'ok' ? view.approvals.data : [];
  const approvals = [
    ...listed,
    ...decided.filter(
      (a) => !listed.some((l) => l.approvalId === a.approvalId || (l.targetId === a.targetId && l.createdAt > a.createdAt)),
    ),
  ];
  const entries = view.entries.kind === 'ok' ? view.entries.data : [];
  return (
    <div className="dk-stack" data-testid="changelog-desk">
      <header className="adm-pagehead">
        <h1>Developer changelog</h1>
        <p className="dk-muted">
          Entries on the developers’ changelog, by area, with the breaking ones on the upcoming page until their release date. Other notices
          have their own desks: <Link href="/notify/notices">Announcements</Link> · <Link href="/notify/incidents">Incident desk</Link> ·{' '}
          <Link href="/notify">Notify health</Link>
        </p>
        <div className="dk-row">
          <button type="button" className="adm-btn" onClick={() => void refresh()} disabled={busy}>
            {busy ? 'Reading…' : 'Read again'}
          </button>
          <span className="dk-asof">As of {formatAsOf(view.asOf)}</span>
        </div>
        {loadFailed && <p className="dk-why">The console could not read the desk again. What is shown is the last read.</p>}
      </header>
      <Outcome reply={reply} />
      {view.approvals.kind === 'failed' && <Failed title="Approvals could not be read" message={view.approvals.message} />}
      <DraftForm key={draftKey} basis={entries[0]?.id ?? null} busy={busy} onSubmit={onSubmit} />
      <section className="dk-stack" aria-labelledby="changelog-list">
        <h2 id="changelog-list">Entries</h2>
        {view.entries.kind === 'failed' ? (
          <Failed title="Changelog entries could not be read" message={view.entries.message} />
        ) : entries.length === 0 ? (
          <p className="dk-muted" data-testid="changelog-none">
            No changelog entries, drafted or published.
          </p>
        ) : (
          entries.map((e) => (
            <EntryCard key={e.id} entry={e} approval={approvalFor(e.id, approvals)} me={view.me} busy={busy} onSubmit={onSubmit} />
          ))
        )}
      </section>
    </div>
  );
}
