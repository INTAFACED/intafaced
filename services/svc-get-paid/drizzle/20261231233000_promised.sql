-- The wallet that the app gave somebody pays from several parts of the app, and svc-money knows what all of them have promised.
-- Whose wallet it is that pays. Null: nobody's here, so no other part of the app pays from it.
ALTER TABLE get_paid.payments ADD COLUMN by_user uuid;
UPDATE get_paid.payments p SET by_user = CASE WHEN p.kind = 'back' THEN p.owner ELSE m.user_id END
  FROM get_paid.members m WHERE m.id = p.member_id AND p.how = 'wallet' AND p.kind IN ('pay', 'back') AND NOT m.by_address AND p.signature IS NOT NULL;
-- Signed, and svc-money hasn't said yes to it yet. Until it has, nothing of it is sent.
ALTER TABLE get_paid.payments ADD COLUMN asks boolean NOT NULL DEFAULT false;
-- Each question has a number, because a no is for good: whoever signs again asks a new one. What is signed in one go has the same.
CREATE SEQUENCE get_paid.takes;
ALTER TABLE get_paid.payments ADD COLUMN take_no bigint;
-- The number of the question that had a yes: svc-money knows the promise by it for as long as it lasts. 0: signed before anybody was asked.
ALTER TABLE get_paid.payments ADD COLUMN promise_no bigint;
-- Why svc-money said no the last time. The signature is gone then.
ALTER TABLE get_paid.payments ADD COLUMN no_code text;
CREATE INDEX payments_asks ON get_paid.payments (take_no) WHERE asks;
