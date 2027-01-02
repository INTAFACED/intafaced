import { z } from 'zod';
import { devicesThatHear } from './device-hearing.js';
import type { WaysGoneDeps } from './ways-gone.js';

const Lines = z
  .object({ created_at: z.date(), reached: z.date().nullable(), refused: z.string().array(), chat: z.boolean() })
  .array()
  .max(1);

/**
 * Since when somebody could hear of a notice. Null: not yet. What we ourselves can't send on is no way of theirs, and neither is one they added since.
 * Fails where nobody can say.
 */
export async function heardSince(
  { sql, targets, liveSignIns, chats }: WaysGoneDeps & { readonly chats: () => boolean },
  userId: string,
  notice: string,
): Promise<Date | null> {
  const [line] = Lines.parse(
    await sql`
      SELECT n.created_at,
        least(
          (SELECT min(d.accepted_at) FROM notify.deliveries d WHERE d.notification_id = n.id AND d.channel <> 'inapp'),
          (SELECT min(t.sent_at) FROM notify.telegram_alerts t
            WHERE t.user_id = n.user_id AND t.alert_key IN ('rang:' || n.id::text, 'danger:' || n.id::text))
        ) AS reached,
        ARRAY(SELECT d.channel FROM notify.deliveries d WHERE d.notification_id = n.id AND d.status = 'refused') AS refused,
        EXISTS (SELECT 1 FROM notify.telegram_links l WHERE l.user_id = n.user_id AND l.lost_at IS NULL AND l.linked_at <= n.created_at) AS chat
      FROM notify.notifications n WHERE n.user_id = ${userId} AND n.source_idempotency_key = ${notice}
      ORDER BY n.created_at LIMIT 1`,
  );
  if (line === undefined) return null;
  if (line.reached !== null) return line.reached;
  if (line.chat && chats()) return null;
  const theirs = (await targets.verified(userId)).filter(
    (one) => !line.refused.includes(one.channel) && one.verifiedAt !== null && one.verifiedAt <= line.created_at,
  );
  const hear = await devicesThatHear(
    targets,
    liveSignIns,
    userId,
    theirs.filter((one) => one.channel === 'push'),
  );
  if (hear === 'unknown') throw new Error('nobody can say which devices are still signed in');
  return hear.length > 0 || theirs.some((one) => one.channel !== 'push') ? null : line.created_at;
}
