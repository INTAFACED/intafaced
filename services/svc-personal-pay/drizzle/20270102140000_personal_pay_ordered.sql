-- When a partner was first told to carry a payment out, written down before they hear of it. From then on they may have done it, so they are asked what
-- became of it before anybody decides anything else. Whoever was asked before this was written down may have been told too.
ALTER TABLE personal_pay.abroad_payments ADD COLUMN ordered_at timestamptz;
UPDATE personal_pay.abroad_payments SET ordered_at = asked_at;
ALTER TABLE personal_pay.shop_passes ADD COLUMN ordered_at timestamptz;
UPDATE personal_pay.shop_passes SET ordered_at = asked_at;
