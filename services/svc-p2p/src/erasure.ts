import type { Sql } from 'postgres';
import { transaction } from '@intafaced/db';
import { lockInstrumentOwners } from './instrument-lock.js';
import { P2pError } from './p2p-service.js';
import { withSpan } from './tracing.js';

export interface ErasureLine {
  readonly category: string;
  readonly rows: number;
  readonly reason?: string;
}

export interface ErasureReport {
  readonly userId: string;
  readonly at: Date;
  readonly erased: ErasureLine[];
  readonly retained: ErasureLine[];
}

export interface P2pExport {
  readonly userId: string;
  readonly at: Date;
  readonly offers: unknown[];
  readonly trades: unknown[];
  readonly disputes: unknown[];
  readonly orderReviews: unknown[];
  readonly remarkCases: unknown[];
  readonly offerEdits: unknown[];
  readonly shareLinks: unknown[];
  readonly presence: unknown | null;
  readonly bulkRuns: unknown[];
  readonly reputation: unknown | null;
  readonly instruments: unknown[];
  readonly riskAcceptances: unknown[];
  readonly notCovered: string[];
}

export class P2pErasure {
  constructor(private readonly sql: Sql) {}

  async exportFor(userId: string): Promise<P2pExport> {
    return withSpan('p2p.export', async () => {
      const [
        offers,
        trades,
        disputes,
        orderReviews,
        remarkCases,
        reputation,
        instruments,
        riskAcceptances,
        offerEdits,
        shareLinks,
        presence,
        bulkRuns,
      ] = await Promise.all([
        this.sql`SELECT * FROM p2p.offers WHERE maker_id = ${userId} ORDER BY created_at`,
        this.sql`SELECT * FROM p2p.p2p_trades WHERE seller_id = ${userId} OR buyer_id = ${userId} ORDER BY created_at`,
        this.sql`
          SELECT d.* FROM p2p.p2p_disputes d
            JOIN p2p.p2p_trades t ON t.id = d.trade_id
           WHERE t.seller_id = ${userId} OR t.buyer_id = ${userId}
           ORDER BY d.opened_at
        `,
        this.sql`
          SELECT * FROM p2p.order_reviews
           WHERE author_id = ${userId} OR subject_id = ${userId}
           ORDER BY created_at
        `,
        this.sql`
          SELECT * FROM p2p.remark_cases
           WHERE reporter_id = ${userId} OR reported_id = ${userId}
           ORDER BY opened_at
        `,
        this.sql`SELECT * FROM p2p.p2p_reputation WHERE user_id = ${userId}`,
        this.sql`
          SELECT id, method_id, country, fiat_currency, label, status, created_at, updated_at, removed_at
            FROM p2p.payment_instruments
           WHERE owner_id = ${userId}
           ORDER BY created_at
        `,
        this.sql`SELECT user_id, version, accepted_at FROM p2p.risk_acceptances WHERE user_id = ${userId} ORDER BY accepted_at`,
        this.sql`SELECT * FROM p2p.offer_edits WHERE maker_id = ${userId} ORDER BY edited_at`,
        this.sql`
          SELECT id, offer_id, created_at, expires_at, revoked_at FROM p2p.offer_share_links
           WHERE maker_id = ${userId}
           ORDER BY created_at
        `,
        this.sql`SELECT * FROM p2p.merchant_presence WHERE user_id = ${userId}`,
        this.sql`SELECT * FROM p2p.offer_bulk_runs WHERE maker_id = ${userId} ORDER BY created_at`,
      ]);

      for (const row of instruments) {
        if (row !== null && typeof row === 'object' && 'details' in row) {
          throw new P2pError('p2p.instrument_kms_required', 'p2p.instrument_kms_required');
        }
      }

      return {
        userId,
        at: new Date(),
        offers: [...offers],
        trades: [...trades],
        disputes: [...disputes],
        orderReviews: [...orderReviews],
        remarkCases: [...remarkCases],
        offerEdits: [...offerEdits],
        shareLinks: [...shareLinks],
        presence: presence[0] ?? null,
        bulkRuns: [...bulkRuns],
        reputation: reputation[0] ?? null,
        instruments: [...instruments],
        riskAcceptances: [...riskAcceptances],
        notCovered: [
          'the values inside your payment instruments — `instruments.reveal`, which access-logs every read (this export deliberately is not a second, unlogged way to read them)',
          'who has looked at your payment instruments (`instruments.accessLog`)',
          'identity, KYC records and sessions (svc-identity)',
          'ledger entries for escrow movements (svc-ledger)',
          'blueprint (blueprint.export)',
          'block/RFQ quotes (rfq.quote / rfq.accept / rfq.expire — firm quotes, not book fills)',
        ],
      };
    });
  }

  async eraseFor(userId: string): Promise<ErasureReport> {
    return withSpan('p2p.erase', async () =>
      transaction(
        this.sql,
        async (tx) => {
          await lockInstrumentOwners(tx, userId);

          const live = await tx<Array<{ id: string; status: string }>>`
            SELECT id, status FROM p2p.p2p_trades
             WHERE (seller_id = ${userId} OR buyer_id = ${userId})
               AND (resolution IS NULL OR settled_at IS NULL)
             ORDER BY created_at
          `;

          if (live.length > 0) {
            throw new P2pError(
              `Erasure is refused while ${live.length} trade(s) are still open or unsettled — ` +
                `the escrow they describe is held in the ledger, and deleting the record of who it belongs to ` +
                `would strand it. Close or settle them first.`,
              'p2p.erase_blocked',
            );
          }

          const erased: ErasureLine[] = [];
          const retained: ErasureLine[] = [];

          const reputation = await tx`DELETE FROM p2p.p2p_reputation WHERE user_id = ${userId} RETURNING user_id`;
          erased.push({ category: 'reputation', rows: reputation.length });

          const edits = await tx`DELETE FROM p2p.offer_edits WHERE maker_id = ${userId} RETURNING offer_id`;
          erased.push({ category: 'ad edits counted against the daily cap', rows: edits.length });

          const links = await tx`DELETE FROM p2p.offer_share_links WHERE maker_id = ${userId} RETURNING id`;
          erased.push({ category: 'share links to ads', rows: links.length });

          const presence = await tx`DELETE FROM p2p.merchant_presence WHERE user_id = ${userId} RETURNING user_id`;
          erased.push({ category: 'presence and operating hours', rows: presence.length });
          const bulk = await tx`DELETE FROM p2p.offer_bulk_runs WHERE maker_id = ${userId} RETURNING idempotency_key`;
          erased.push({ category: 'bulk ad actions', rows: bulk.length });

          const followed = await tx`
            DELETE FROM p2p.follower_notices WHERE follower_id = ${userId} OR trader_id = ${userId} RETURNING offer_id
          `;
          erased.push({ category: 'followed-trader notices', rows: followed.length });

          const offers = await tx`
            DELETE FROM p2p.offers o
             WHERE o.maker_id = ${userId}
               AND NOT EXISTS (SELECT 1 FROM p2p.p2p_trades t WHERE t.offer_id = o.id)
            RETURNING id
          `;
          erased.push({ category: 'offers (never traded)', rows: offers.length });

          const removals = await tx`DELETE FROM p2p.method_removal_pauses WHERE maker_id = ${userId} RETURNING instrument_id`;
          erased.push({ category: 'ads paused by a removed payment method', rows: removals.length });

          const instruments = await tx`
            UPDATE p2p.payment_instruments
               SET status = 'removed', details = NULL, removed_at = now(), updated_at = now()
             WHERE owner_id = ${userId} AND status = 'active'
            RETURNING id
          `;
          erased.push({ category: 'payment instrument details', rows: instruments.length });

          const snapshots = await tx`
            UPDATE p2p.trade_payment_instruments
               SET details = NULL, purged_at = now()
             WHERE owner_id = ${userId} AND purged_at IS NULL
            RETURNING trade_id
          `;
          erased.push({ category: 'payment details frozen onto trades', rows: snapshots.length });

          const acceptances = await tx`DELETE FROM p2p.risk_acceptances WHERE user_id = ${userId} RETURNING version`;
          erased.push({ category: 'risk notice acceptances', rows: acceptances.length });

          const tradedOffers = await tx<Array<{ n: string }>>`
            SELECT count(*) AS n FROM p2p.offers o
             WHERE o.maker_id = ${userId} AND EXISTS (SELECT 1 FROM p2p.p2p_trades t WHERE t.offer_id = o.id)
          `;
          if (Number(tradedOffers[0]!.n) > 0) {
            retained.push({
              category: 'offers (traded against)',
              rows: Number(tradedOffers[0]!.n),
              reason:
                'A settled trade references the offer it was taken from, and the price and terms it was taken at. ' +
                'Deleting the offer would leave the counterparty holding half a contract.',
            });
          }

          const trades = await tx<Array<{ n: string }>>`
            SELECT count(*) AS n FROM p2p.p2p_trades WHERE seller_id = ${userId} OR buyer_id = ${userId}
          `;
          if (Number(trades[0]!.n) > 0) {
            retained.push({
              category: 'settled trades',
              rows: Number(trades[0]!.n),
              reason:
                'A settled trade is the audit trail for a movement of value that svc-ledger recorded — §5 requires ' +
                'every movement to be explainable, and it names a counterparty who did not ask to be erased. ' +
                'Pseudonymisation is the right answer here and is not built (stage 3).',
            });
          }

          const disputes = await tx<Array<{ n: string }>>`
            SELECT count(*) AS n FROM p2p.p2p_disputes d
              JOIN p2p.p2p_trades t ON t.id = d.trade_id
             WHERE t.seller_id = ${userId} OR t.buyer_id = ${userId}
          `;
          if (Number(disputes[0]!.n) > 0) {
            retained.push({
              category: 'disputes and their evidence',
              rows: Number(disputes[0]!.n),
              reason:
                'A dispute is a record of two people disagreeing, and the evidence in it was filed BY and ABOUT ' +
                'both of them. It is append-only by construction, and one party erasing it would remove the ' +
                "other party's account of what happened.",
            });
          }

          const remarkCases = await tx<Array<{ n: string }>>`
            SELECT count(*) AS n FROM p2p.remark_cases WHERE reporter_id = ${userId} OR reported_id = ${userId}
          `;
          if (Number(remarkCases[0]!.n) > 0) {
            retained.push({
              category: 'reports of a sensitive payment-note remark',
              rows: Number(remarkCases[0]!.n),
              reason:
                'A remark case is one party reporting what the other wrote in a payment note, and staff decide it. ' +
                "Erasing it at either party's request would remove the record a decision rests on, or the account " +
                'of the person who reported it.',
            });
          }

          const orderReviews = await tx<Array<{ n: string }>>`
            SELECT count(*) AS n FROM p2p.order_reviews
             WHERE author_id = ${userId} OR subject_id = ${userId}
          `;
          if (Number(orderReviews[0]!.n) > 0) {
            retained.push({
              category: 'order reviews',
              rows: Number(orderReviews[0]!.n),
              reason:
                "The other party's rating and words stay. A review names both sides of a settled trade, and deleting " +
                "it would remove the counterparty's account of how the trade went.",
            });
          }

          const instrumentShells = await tx<Array<{ n: string }>>`
            SELECT count(*) AS n FROM p2p.payment_instruments WHERE owner_id = ${userId}
          `;
          if (Number(instrumentShells[0]!.n) > 0) {
            retained.push({
              category: 'payment instrument records, without their details',
              rows: Number(instrumentShells[0]!.n),
              reason:
                'The account details are gone; what is left is the row, its label and a hash of what it used to be. ' +
                'The access log and the destinations frozen onto settled trades both point at it, so deleting it ' +
                'would take away the record of who looked at your details along with the details.',
            });
          }

          const accessLog = await tx<Array<{ n: string }>>`
            SELECT count(*) AS n FROM p2p.instrument_access_log
             WHERE owner_id = ${userId} OR viewer_id = ${userId}
          `;
          if (Number(accessLog[0]!.n) > 0) {
            retained.push({
              category: 'payment instrument access log',
              rows: Number(accessLog[0]!.n),
              reason:
                'This is the record of who looked at your account details and when, and it is append-only by a ' +
                'database trigger — it cannot be edited by this service or by anyone holding a session. ' +
                'Erasing it on request would delete the evidence of a leak at the request of whoever caused it.',
            });
          }

          const [stillLive, stillHeld] = await Promise.all([
            tx<Array<{ n: string }>>`
              SELECT count(*) AS n FROM p2p.p2p_trades
               WHERE (seller_id = ${userId} OR buyer_id = ${userId})
                 AND (resolution IS NULL OR settled_at IS NULL)
            `,
            tx<Array<{ n: string }>>`
              SELECT
                (SELECT count(*) FROM p2p.payment_instruments
                  WHERE owner_id = ${userId} AND status = 'active')
                + (SELECT count(*) FROM p2p.trade_payment_instruments
                    WHERE owner_id = ${userId} AND (purged_at IS NULL OR details IS NOT NULL))
                AS n
            `,
          ]);

          if (Number(stillLive[0]!.n) > 0 || Number(stillHeld[0]!.n) > 0) {
            throw new P2pError(
              `Erasure was overtaken: ${stillLive[0]!.n} trade(s) became live and ${stillHeld[0]!.n} payment ` +
                `destination(s) are still readable at the end of the transaction that was about to report them erased. ` +
                `Nothing was written. Retry — the report this would have returned was not true.`,
              'p2p.erase_raced',
            );
          }

          return { userId, at: new Date(), erased, retained };
        },
        { isolation: 'read committed', maxAttempts: 3 },
      ),
    );
  }
}
