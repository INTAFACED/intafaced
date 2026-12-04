-- intafaced:destructive deletes the claimed plans of copies that were skipped at placing and never placed (#12985); they held no order
-- trade.copy_mirrored_fills · gives back the plans of copies refused at placing. Reversal: 20261204094227_copy_release_refused_plans.down.sql
--
-- A copy refused at placing kept its claimed plan, so the follower's most in total (copy_follows.exposure), most per
-- contract and most per day went on counting a copy that never happened. From now on the copy driver gives a refused
-- copy's plan back in the step that records its skip (src/copy/copy-service.ts); this gives back the ones already
-- stored. A plan is given back only when its fill has a `skipped` step and no copy was placed for it, and the follow's
-- exposure falls by exactly the notional of the plans deleted: exposure is the sum of the follow's claimed plans, as only
-- claiming a plan raises it. The skip rows stay, so those fills stay skipped.

WITH released AS (
  DELETE FROM trade.copy_mirrored_fills mf
   WHERE EXISTS (SELECT 1 FROM trade.copy_mirror_events e
                  WHERE e.follow_id = mf.follow_id AND e.leader_fill_id = mf.fill_id AND e.kind = 'skipped')
     AND NOT EXISTS (SELECT 1 FROM trade.copy_placed_mirrors p
                      WHERE p.follow_id = mf.follow_id AND p.fill_id = mf.fill_id)
  RETURNING mf.follow_id, mf.notional
)
UPDATE trade.copy_follows f
   SET exposure = GREATEST(f.exposure - r.total, 0), updated_at = now()
  FROM (SELECT follow_id, sum(notional) AS total FROM released GROUP BY follow_id) r
 WHERE f.follow_id = r.follow_id;
