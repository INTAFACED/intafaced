import type { WebhookEventType } from '@intafaced/payout-desk-contract';
import type { App } from '../app.js';
import { newId, sha256 } from '../ids.js';
import type { Db } from '../store/db.js';

/**
 * Records an event and who must hear of it, in the caller's own transaction. `key` names the fact, so the same fact always has the
 * same event id and is recorded once, however often we come past it.
 */
export async function emit(
  app: App,
  tx: Db,
  event: { firmId: string; type: WebhookEventType; key: string; data: () => Promise<object> },
): Promise<void> {
  const id = `evt_${sha256(`${event.type}:${event.key}`).slice(0, 40)}`;
  const [known] = await tx`SELECT 1 FROM webhook_events WHERE event_id = ${id}`;
  if (known) return;
  const body = JSON.stringify({ id, type: event.type, testnet: true, createdAt: new Date().toISOString(), data: await event.data() });
  const [added] = await tx`
    INSERT INTO webhook_events (event_id, firm_id, type, body) VALUES (${id}, ${event.firmId}, ${event.type}, ${body})
    ON CONFLICT DO NOTHING RETURNING event_id`;
  if (!added) return;
  const endpoints = await tx<{ id: string }[]>`SELECT id FROM webhook_endpoints WHERE firm_id = ${event.firmId} AND removed_at IS NULL`;
  for (const endpoint of endpoints)
    await tx`
      INSERT INTO webhook_outbox (id, event_id, endpoint_id, tries_left)
      VALUES (${newId()}, ${id}, ${endpoint.id}, ${app.settings.webhookRetrySeconds.length + 1})`;
}
