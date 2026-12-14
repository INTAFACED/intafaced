import 'server-only';
import { createHash } from 'node:crypto';
import { type FounderCallContext, partFrom, founderRecordRead } from '@/lib/desk';
import { NOTIFY, anyData, loadPublishApprovals, reply } from './incidents-server';
import { readChangelogEntries, type ChangelogDeskView, type ChangelogDraftInput } from './changelog-model';
import { NOTIFY_OPERATOR_NOTICES, NOTIFY_DRAFT_NOTICE } from '@intafaced/contracts/notify-notify-procedures';

const LIST_LIMIT = 50;

export async function loadChangelogDesk(ctx: FounderCallContext): Promise<ChangelogDeskView> {
  const [entries, approvals] = await Promise.all([
    founderRecordRead(ctx, NOTIFY_OPERATOR_NOTICES, { kind: 'changelog', limit: LIST_LIMIT }, readChangelogEntries),
    loadPublishApprovals(ctx),
  ]);
  return {
    entries: partFrom(entries, (d) => d, NOTIFY),
    approvals,
    me: ctx.session.userId,
    asOf: new Date().toISOString(),
  };
}

const today = (now: Date) => now.toISOString().slice(0, 10);

function changelogDraftKey(founder: string, input: ChangelogDraftInput & { basis: string | null }): string {
  const fields = [
    input.basis,
    input.title.trim(),
    input.body.trim(),
    input.area,
    input.breaking,
    input.releaseOn,
    input.migrationNote?.trim() || null,
  ];
  return `changelog-draft:${createHash('sha256')
    .update(JSON.stringify([founder, fields]))
    .digest('hex')
    .slice(0, 48)}`;
}

export async function draftChangelogEntry(
  ctx: FounderCallContext,
  input: ChangelogDraftInput & { basis: string | null },
  now: Date = new Date(),
) {
  return reply(
    await founderRecordRead(
      ctx,
      NOTIFY_DRAFT_NOTICE,
      {
        kind: 'changelog',
        title: input.title.trim(),
        body: input.body.trim(),
        changelog: {
          area: input.area,
          breaking: input.breaking,
          addedOn: today(now),
          releaseOn: input.releaseOn,
          migrationNote: input.migrationNote?.trim() || null,
        },
        clientRequestId: changelogDraftKey(ctx.session.userId, input),
      },
      anyData,
    ),
    'drafted',
  );
}
