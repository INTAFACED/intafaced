-- A till asks which of its open codes somebody is paying right now, by the code alone.
CREATE INDEX shop_payments_of_code ON bank.shop_payments(code);
