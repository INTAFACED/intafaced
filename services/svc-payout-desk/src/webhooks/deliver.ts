import { createHmac } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { messageOf } from '@intafaced/feature-kit';
import { signWebhook, WEBHOOK_SIGNATURE_HEADER, type DeliveryErrorCode } from '@intafaced/payout-desk-contract';
import type { App } from '../app.js';
import { stopPoint } from '../stop-point.js';
import { transact } from '../store/db.js';
import { LOOKUP_MS, webhookTarget, type Target } from './address.js';

const TIMEOUT_MS = 10_000;
/** Longer than one try can take: a claim that outlives this belonged to a process that died. */
const CLAIM_SECONDS = (LOOKUP_MS + TIMEOUT_MS) / 1000 + 5;
/** Deliveries on their way at the same time: in all, and for one firm, so a slow firm waits for itself only. */
const PLACES = { all: 40, firm: 4 };

/** Made from our own secret, so a stolen database does not let anyone sign as us. */
export const endpointSecret = (app: App, endpointId: string): string =>
  `whsec_${createHmac('sha256', app.settings.secret).update(`webhook:${endpointId}`).digest('base64url')}`;

function post(target: Target, body: string, headers: Record<string, string>): Promise<number> {
  return new Promise((resolve, reject) => {
    const { url, ip } = target;
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const named = isIP(url.hostname.replace(/^\[|\]$/g, '')) === 0;
    const req = send(
      {
        host: ip,
        port: url.port === '' ? undefined : Number(url.port),
        path: `${url.pathname}${url.search}`,
        method: 'POST',
        headers: { ...headers, host: url.host, 'content-length': Buffer.byteLength(body) },
        ...(url.protocol === 'https:' && named ? { servername: url.hostname } : {}),
        agent: false,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
      (res) => {
        // A redirect is an answer like any other: it is never followed, so it cannot lead into a private network.
        resolve(res.statusCode ?? 0);
        res.destroy();
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

interface Claim {
  id: string;
  firm_id: string;
  event_id: string;
  endpoint_id: string;
  tries_left: number;
  url: string;
  body: string;
  attempt: number;
}

export class Webhooks {
  private readonly busy = new Map<Promise<void>, string>();

  constructor(private readonly app: App) {}

  /** Waits for the deliveries that are on their way. */
  async idle(): Promise<void> {
    await Promise.all(this.busy.keys());
  }

  /** Starts what is due and does not wait for it, so one slow address holds up no other firm. */
  async tick(): Promise<void> {
    const free = PLACES.all - this.busy.size;
    if (free <= 0) return;
    for (const claim of await this.claim(free)) {
      const done = this.deliver(claim)
        .catch((err: unknown) =>
          this.app.log.warn({ delivery: claim.id, err: messageOf(err).slice(0, 300) }, 'a delivery could not be recorded'),
        )
        .finally(() => this.busy.delete(done));
      this.busy.set(done, claim.firm_id);
    }
  }

  /** Takes due deliveries, each firm's first before anybody's second. Each try is recorded before it is made. */
  private async claim(free: number): Promise<Claim[]> {
    const taken: Record<string, number> = {};
    for (const firm of this.busy.values()) taken[firm] = (taken[firm] ?? 0) + 1;
    return transact(this.app.sql, async (tx) => {
      const rows = await tx<Claim[]>`
        SELECT o.id, e.firm_id, o.event_id, o.endpoint_id, o.tries_left, w.url, e.body,
          (SELECT count(*)::int + 1 FROM webhook_deliveries d WHERE d.event_id = o.event_id AND d.endpoint_id = o.endpoint_id) AS attempt
        FROM webhook_outbox o
        JOIN webhook_endpoints w ON w.id = o.endpoint_id
        JOIN webhook_events e ON e.event_id = o.event_id
        WHERE o.state = 'pending' AND o.next_try_at <= now() AND w.removed_at IS NULL AND o.id IN (
          SELECT id FROM (
            SELECT q.id, q.next_try_at, f.firm_id, row_number() OVER (PARTITION BY f.firm_id ORDER BY q.next_try_at, q.created_at)
              + coalesce((${JSON.stringify(taken)}::text::jsonb ->> f.firm_id::text)::int, 0) AS place
            FROM webhook_outbox q JOIN webhook_events f ON f.event_id = q.event_id
            JOIN webhook_endpoints u ON u.id = q.endpoint_id AND u.removed_at IS NULL
            WHERE q.state = 'pending' AND q.next_try_at <= now()
          ) ranked WHERE place <= ${PLACES.firm} ORDER BY place, next_try_at LIMIT ${free}
        )
        FOR UPDATE OF o SKIP LOCKED`;
      for (const r of rows) {
        await tx`UPDATE webhook_outbox SET next_try_at = now() + ${CLAIM_SECONDS} * interval '1 second' WHERE id = ${r.id}`;
        await tx`INSERT INTO webhook_deliveries (event_id, endpoint_id, attempt) VALUES (${r.event_id}, ${r.endpoint_id}, ${r.attempt})`;
      }
      return [...rows];
    });
  }

  private async deliver(claim: Claim): Promise<void> {
    const { app } = this;
    const retry = app.settings.webhookRetrySeconds;
    let status: number | null = null;
    let error: string | null = null;
    let code: DeliveryErrorCode | null = null;
    try {
      const target = await webhookTarget(claim.url, app.settings.webhookTestHosts);
      if (target === null) [code, error] = ['address_refused', 'The address must be https, resolve, and not point into a private network.'];
      else {
        status = await post(target, claim.body, {
          'content-type': 'application/json',
          'user-agent': 'payout-desk-webhooks/1',
          'payout-desk-event-id': claim.event_id,
          [WEBHOOK_SIGNATURE_HEADER]: signWebhook(endpointSecret(app, claim.endpoint_id), claim.body, Math.floor(Date.now() / 1000)),
        });
        if (status < 200 || status > 299) [code, error] = ['bad_answer', `the firm answered ${status}`];
      }
    } catch (err) {
      [code, error] = ['no_answer', (err instanceof Error ? err.message : String(err)).slice(0, 200)];
    }
    stopPoint('webhook.sent');
    const left = claim.tries_left - 1;
    const wait = retry[retry.length - left] ?? retry.at(-1) ?? 60;
    await transact(app.sql, async (tx) => {
      await tx`
        UPDATE webhook_deliveries SET finished_at = now(), status = ${status}, error_code = ${code}, error = ${error}
        WHERE event_id = ${claim.event_id} AND endpoint_id = ${claim.endpoint_id} AND attempt = ${claim.attempt}`;
      if (error === null) await tx`UPDATE webhook_outbox SET state = 'delivered', tries_left = ${left} WHERE id = ${claim.id}`;
      // A failure only counts while nobody else has taken this delivery on: it must never undo a later success.
      else
        await tx`
          UPDATE webhook_outbox SET tries_left = ${left}, next_try_at = now() + ${wait} * interval '1 second',
            state = ${left <= 0 ? 'failed' : 'pending'}
          WHERE id = ${claim.id} AND state = 'pending' AND tries_left = ${claim.tries_left} AND NOT EXISTS (
            SELECT 1 FROM webhook_deliveries WHERE event_id = ${claim.event_id} AND endpoint_id = ${claim.endpoint_id}
              AND attempt > ${claim.attempt})`;
    });
  }
}
