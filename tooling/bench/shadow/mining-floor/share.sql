\set n random(1, 1000000000)
\set u random(0, 19)
BEGIN;
INSERT INTO mining_pool.windows (window_id, epoch, asset_id, reward, fee_bps, status) VALUES ('pgb-w', NULL, 'TEST', NULL, NULL, 'open') ON CONFLICT DO NOTHING;
SELECT status, (asset_id = 'TEST' AND reward IS NOT DISTINCT FROM NULL::numeric AND fee_bps IS NOT DISTINCT FROM NULL::integer AND epoch IS NOT DISTINCT FROM NULL::integer) AS same FROM mining_pool.windows WHERE window_id = 'pgb-w' FOR UPDATE;
INSERT INTO mining_pool.workers (id, user_id, name) VALUES ('worker-pu-' || (:u)::text || '-rig0', 'pu' || (:u)::text, 'rig0') ON CONFLICT DO NOTHING;
SELECT w.id, w.user_id, w.name, w.mode FROM mining_pool.workers w JOIN unnest(ARRAY['pu' || (:u)::text]::text[], ARRAY['rig0']::text[]) AS p(user_id, name) ON w.user_id = p.user_id AND w.name = p.name ORDER BY w.user_id, w.name FOR UPDATE OF w;
INSERT INTO mining_pool.shares (share_id, window_id, miner_id, weight, worker_id, pow_nonce, solo, testnet) VALUES ('pgb-' || (:n)::text || '-' || (:client_id)::text || '-' || random(), 'pgb-w', 'pu' || (:u)::text, NULL, 'worker-pu-' || (:u)::text || '-rig0', 'n' || (:n)::text || random(), false, true) ON CONFLICT DO NOTHING RETURNING share_id;
COMMIT;
SELECT epoch FROM mining_pool.windows WHERE window_id = 'pgb-w';
