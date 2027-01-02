ALTER TABLE bank.bank_orders ADD COLUMN repeated_from uuid REFERENCES bank.bank_orders(id);
CREATE UNIQUE INDEX bank_one_repeat ON bank.bank_orders (repeated_from)
  WHERE repeated_from IS NOT NULL AND stage NOT IN ('cancelled','returned','stopped');
