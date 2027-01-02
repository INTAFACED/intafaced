-- Save the chosen medium with the claim so recovery never switches to virtual.
ALTER TABLE bank.test_bills ADD COLUMN medium text NOT NULL DEFAULT 'virtual'
  CHECK (medium IN ('virtual','metal'));
