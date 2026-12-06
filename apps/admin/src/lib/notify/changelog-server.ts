import 'server-only';
import { createHash } from 'node:crypto';
import { type FounderCallContext, partFrom, founderRecordRead } from '@/lib/desk';
import { NOTIFY, anyData, loadPublishApprovals, reply } from './incidents-server';
import { readChangelogEntries, type ChangelogDeskView, type ChangelogDraftInput } from './changelog-model';
import { NOTIFY_OPERATOR_NOTICES, NOTIFY_DRAFT_NOTICE } from '@intafaced/contracts/notify-notify-procedures';

/**
 * The developer changelog desk as the signed-in founder (DV-versioning-02, J-developer-18 #4). svc-notify holds the
 * entries (`notify.operatorNotices` of kind `changelog`, drafts included) and takes drafts (`notify.draftNotice`) and the
 * same four-eyes publish as incidents and announcements. Publishing puts the entry on /developers/changelog under its
 * area, and a breaking one with a release date on /developers/changelog/upcoming until that day.
 */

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

/** The UTC day a founder writes an entry: its added-on day. */
const today = (now: Date) => now.toISOString().slice(0, 10);

/**
 * The draft's key is its content and the newest entry the founder saw when writing it (`basis`): a lost reply sent again
 * finds the same draft, while the same words written again after the desk moved on are a new draft.
 */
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
