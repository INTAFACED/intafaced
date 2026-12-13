import type { Sql } from 'postgres';

export async function recordRailDisputeDeadline(
  sql: Sql,
  input: {
    merchantId: string;
    disputeId: string;
    evidenceDueBy: Date | null;
    railEventId: string;
  },
): Promise<void> {
  const disputeId = input.disputeId.trim();
  const railEventId = input.railEventId.trim();
  if (!disputeId || !railEventId) return;
  await sql`
    INSERT INTO pay.dispute_response_deadlines (merchant_id, dispute_id, response_due_at, rail_event_id)
    VALUES (${input.merchantId}, ${disputeId}, ${input.evidenceDueBy}, ${railEventId})
    ON CONFLICT (merchant_id, dispute_id) DO UPDATE
      SET response_due_at = EXCLUDED.response_due_at,
          rail_event_id = EXCLUDED.rail_event_id,
          recorded_at = now()
    WHERE pay.dispute_response_deadlines.response_due_at IS NULL
      AND EXCLUDED.response_due_at IS NOT NULL
  `;
}
