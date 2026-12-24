import type { WorkItem, WorkItemsOutput } from '@intafaced/contracts';
import { workItemsOutputSchema } from '@intafaced/contracts/home-work-items';
import { IDENTITY_WORK_ITEMS } from '@intafaced/contracts/home-work-items-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { codedRefusal } from './record-refusal.js';
import { TRADING_CHECKS_REVIEWER } from './kyc/trading-checks.js';
import type { Sql } from 'postgres';

type NewestRecord = {
  readonly id: string;
  readonly status: 'pending' | 'approved' | 'rejected' | 'expired';
  readonly expires_at: Date | null;
};

const LINK = '/verification';
const SECURITY = '/uc/safe';
const NEW_DEVICE_ITEMS = 20;

export function verificationItem(
  userId: string,
  newest: NewestRecord | null,
  now: Date,
  { liveApproval = false, asked = false }: { readonly liveApproval?: boolean; readonly asked?: boolean } = {},
): WorkItem | null {
  const item = (id: string, severity: WorkItem['severity'], titleKey: string, dueAt?: Date): WorkItem => ({
    id: `verification:${id}`,
    kind: 'verification',
    source: 'identity',
    severity,
    titleKey,
    link: LINK,
    ...(dueAt ? { dueAt: dueAt.toISOString() } : {}),
  });
  if (!newest) return asked ? item(userId, 'action', 'identity.verification.start') : null;
  if (newest.status === 'pending') return item(newest.id, 'info', 'identity.verification.pending');
  if (liveApproval) return null;
  if (newest.status === 'rejected') return item(newest.id, 'action', 'identity.verification.rejected');
  const lapsed = newest.status === 'expired' || (newest.expires_at !== null && newest.expires_at.getTime() <= now.getTime());
  if (lapsed) return item(newest.id, 'action', 'identity.verification.expired', newest.expires_at ?? undefined);
  return null;
}

export function newDeviceItem(noticeKey: string): WorkItem {
  return {
    id: `new_device:${noticeKey}`,
    kind: 'new_device',
    source: 'identity',
    severity: 'action',
    titleKey: 'identity.new_device.review',
    link: SECURITY,
  };
}

async function newDeviceItems(sql: Sql, userId: string, now = new Date()): Promise<WorkItem[]> {
  const rows = await sql<Array<{ notice_key: string }>>`
    SELECT notice_key FROM (
      SELECT DISTINCT ON (e.trusted_device_id) e.notice_key, e.changed_at, e.created_at, e.id
        FROM security_factor_events e JOIN trusted_devices t ON t.id = e.trusted_device_id AND t.user_id = e.user_id
       WHERE ${userId}::uuid IS NOT NULL AND e.change = 'new_device' AND e.reviewed_at IS NULL
         AND t.removed_at IS NULL AND (t.trusted_until IS NULL OR t.trusted_until > ${now})
       ORDER BY e.trusted_device_id, e.changed_at DESC, e.created_at DESC, e.id DESC
    ) newest
     ORDER BY changed_at DESC, created_at DESC, id DESC
     LIMIT ${NEW_DEVICE_ITEMS}
  `;
  return rows.map((row) => newDeviceItem(row.notice_key));
}

async function listVerificationItems(sql: Sql, userId: string, now = new Date()): Promise<WorkItemsOutput> {
  const rows = await sql<Array<NewestRecord & { live: boolean }>>`
    SELECT id, status, expires_at,
           EXISTS (
             SELECT 1 FROM kyc_records a
              WHERE a.user_id = ${userId} AND a.status = 'approved' AND a.reviewed_by IS DISTINCT FROM ${TRADING_CHECKS_REVIEWER}
                AND (a.expires_at IS NULL OR a.expires_at > ${now})
           ) AS live
      FROM kyc_records
     WHERE user_id = ${userId} AND reviewed_by IS DISTINCT FROM ${TRADING_CHECKS_REVIEWER}
     ORDER BY created_at DESC, id DESC LIMIT 1
  `;
  const [draft] = await sql`SELECT 1 FROM kyc_profile_drafts WHERE user_id = ${userId} AND record_id IS NULL`;
  const newest = rows[0];
  const found = verificationItem(userId, newest ? { id: newest.id, status: newest.status, expires_at: newest.expires_at } : null, now, {
    liveApproval: newest?.live ?? false,
    asked: draft !== undefined,
  });
  return workItemsOutputSchema.parse({ items: found ? [found] : [] });
}

type Principal = { userId: string; kid?: string | null; sub_account?: string | null };

export function createWorkItemsRouter(sql: Sql) {
  return router({
    workItems: router({
      list: mountRecord(
        IDENTITY_WORK_ITEMS,
        async ({ ctx }) => {
          const principal = ctx.principal as Principal;
          if (principal.kid || principal.sub_account) {
            throw new TRPCError({
              code: 'FORBIDDEN',
              message: 'Sign in on this device to see what needs you [identity.work_items_delegated]',
            });
          }
          const now = new Date();
          const [verification, devices] = await Promise.all([
            listVerificationItems(sql, principal.userId, now),
            newDeviceItems(sql, principal.userId, now),
          ]);
          return workItemsOutputSchema.parse({ items: [...verification.items, ...devices] });
        },
        codedRefusal,
      ),
    }),
  });
}
