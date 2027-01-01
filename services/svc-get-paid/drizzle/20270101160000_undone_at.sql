-- When the network took a payment back that had been in a block. Whoever was told "Paid" has to hear it, and the row forgets what it saw there. Empty: that
-- never happened, or the payment is in a block again.
ALTER TABLE get_paid.payments ADD COLUMN undone_at timestamptz;
