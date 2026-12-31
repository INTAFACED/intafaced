-- A stand-in decision and the shop's presentation refer to one purchase.
ALTER TABLE bank.card_notices ADD COLUMN standby bigint NOT NULL DEFAULT 0 CHECK (standby >= 0);
ALTER TABLE bank.test_bills ADD COLUMN attempt uuid, ADD COLUMN next_try timestamptz;
UPDATE bank.test_bills SET attempt=id,next_try=now() WHERE payer_id IS NOT NULL;
CREATE INDEX bills_waiting ON bank.test_bills(next_try) WHERE next_try IS NOT NULL;
CREATE VIEW bank.purchase_status AS
 SELECT DISTINCT ON (card_id,purchase)
    card_id,purchase,seq,held,charged,returned,excess,standby,disputed,deadline,closed,
    min(recorded_at) OVER (PARTITION BY card_id,purchase) AS started_at
 FROM bank.card_notices WHERE done ORDER BY card_id,purchase,seq DESC;

CREATE VIEW bank.till_status AS
 SELECT b.*, now() >= b.expires_at AS expired, coalesce(s.held,0) AS open_hold,
   CASE
     WHEN s.excess>0 OR s.standby>0 OR s.disputed>0 THEN 'review'
     WHEN s.charged>0 AND s.charged=s.returned THEN 'refunded'
     WHEN s.returned>0 THEN 'partially_refunded'
     WHEN s.charged=b.minor AND s.held=0 THEN 'paid'
     WHEN s.charged>0 AND s.closed THEN 'review'
     WHEN s.charged>0 THEN 'partially_paid'
     WHEN s.deadline>0 AND s.closed THEN 'refunded'
     WHEN s.deadline>0 THEN 'checking'
     WHEN now()>=b.expires_at THEN 'expired'
     WHEN s.closed AND s.held=0 THEN 'declined'
     WHEN b.payer_id IS NOT NULL THEN 'checking'
     ELSE 'open' END AS state,
   (s.deadline IS NULL OR s.deadline=0) AND (NOT coalesce(s.closed,false) OR s.standby>0)
   AND NOT EXISTS (SELECT 1 FROM bank.card_notices n WHERE n.card_id=b.card_id
       AND n.purchase='bill-'||coalesce(b.attempt,b.id)::text AND NOT n.done AND n.notice='cleared') AS may_present
 FROM bank.test_bills b LEFT JOIN bank.purchase_status s
 ON s.card_id=b.card_id AND s.purchase='bill-'||coalesce(b.attempt,b.id)::text;
