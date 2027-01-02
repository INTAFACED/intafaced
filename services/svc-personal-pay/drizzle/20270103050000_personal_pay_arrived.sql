-- When the block that a payment arrived in was made, as the network says it. Null: it hasn't arrived, or that was before this column.
ALTER TABLE personal_pay.payments ADD COLUMN arrived_at timestamptz;
