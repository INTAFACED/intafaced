-- #11896: recompute each reputation's release-time counters from the trades where that user was the seller.
--
-- Before #10041 a released trade added a release-time sample to the buyer's reputation as well as the seller's, so a
-- buy-only account could hold a non-zero `avg_release_secs` and the `fast-release` badge. The counters don't record which
-- side a sample came from, so they are rebuilt from `p2p_trades`: one sample per released trade the user sold in, its
-- seconds from escrow to resolution, rounded the way `settleTrade` rounds them (whole milliseconds, then to the second).
-- Only the release counters, the average and the badges change; trade counts and the completion rate are untouched.
-- An erased user has no reputation row, so nothing is written back for them. No balance is stored here.
-- Re-running it gives the same rows.
-- Reversal: 20261130174341_p2p_reputation_seller_release_samples.down.sql
WITH seller_releases AS (
  SELECT
    t."seller_id" AS user_id,
    count(*)::integer AS samples,
    sum(
      CASE WHEN t."escrowed_at" IS NULL THEN 0
      ELSE GREATEST(0, round(
        (floor(extract(epoch FROM t."resolved_at") * 1000) - floor(extract(epoch FROM t."escrowed_at") * 1000)) / 1000.0
      ))
      END
    )::bigint AS secs
  FROM "p2p"."p2p_trades" t
  WHERE t."resolution" = 'released'
  GROUP BY t."seller_id"
),
recounted AS (
  SELECT
    r."user_id",
    COALESCE(s.samples, 0) AS samples,
    COALESCE(s.secs, 0) AS secs,
    CASE WHEN COALESCE(s.samples, 0) > 0 THEN round(s.secs::numeric / s.samples)::integer ELSE 0 END AS avg_secs
  FROM "p2p"."p2p_reputation" r
  LEFT JOIN seller_releases s ON s.user_id = r."user_id"
)
UPDATE "p2p"."p2p_reputation" r
   SET "release_samples" = c.samples,
       "total_release_secs" = c.secs,
       "avg_release_secs" = c.avg_secs,
       -- BADGE_RULES in src/reputation.ts, in its order.
       "badges" = array_remove(ARRAY[
         CASE WHEN r."completed" >= 1 THEN 'first-trade' END,
         CASE WHEN r."completed" >= 10 AND r."completion_rate" >= 0.95 THEN 'reliable' END,
         CASE WHEN c.samples >= 10 AND c.avg_secs > 0 AND c.avg_secs <= 300 THEN 'fast-release' END,
         CASE WHEN r."completed" >= 50 AND r."completion_rate" >= 0.98 AND r."disputes_lost" = 0 THEN 'spotless' END
       ]::text[], NULL),
       "updated_at" = now()
  FROM recounted c
 WHERE c."user_id" = r."user_id"
   AND (r."release_samples", r."total_release_secs") IS DISTINCT FROM (c.samples, c.secs);
