-- Up to which block the contract's own refunds have been looked through. One row: they are read in order, each block once.
CREATE TABLE personal_pay.refunds_read (
  one boolean PRIMARY KEY DEFAULT true CHECK (one),
  block bigint NOT NULL
);
