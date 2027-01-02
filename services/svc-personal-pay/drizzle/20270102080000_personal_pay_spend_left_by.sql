-- The transaction in which a payment's dollars left the wallet. Its later steps are transactions of their own.
ALTER TABLE personal_pay.spends ADD COLUMN left_tx text;
UPDATE personal_pay.spends SET left_tx = seen_tx WHERE seen = 'held';
