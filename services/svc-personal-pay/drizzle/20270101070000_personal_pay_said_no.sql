-- Why svc-money said no to the last signature, which was thrown away with it. A no can come long after the press, and then whoever pressed reads it here.
-- Whoever signs again asks anew, and then nothing of it stands here any more.
ALTER TABLE personal_pay.payments ADD COLUMN said_no text;
ALTER TABLE personal_pay.links ADD COLUMN said_no text;
