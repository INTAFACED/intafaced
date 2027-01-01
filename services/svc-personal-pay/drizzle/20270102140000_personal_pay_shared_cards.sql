-- A card that its owner shared with somebody. Who the two are to each other by name, and the owner's own word that ends it, kept since it was made: it can do
-- nothing else, so it goes out with one press and also while the owner's account is frozen.
ALTER TABLE personal_pay.held_cards ADD COLUMN owner_handle text;
ALTER TABLE personal_pay.held_cards ADD COLUMN holder_handle text;
ALTER TABLE personal_pay.held_cards ADD COLUMN end_ready text;
ALTER TABLE personal_pay.held_cards ADD CONSTRAINT held_cards_shared CHECK (
  holder = owner OR (end_ready IS NOT NULL AND owner_handle IS NOT NULL AND holder_handle IS NOT NULL AND holder_wallet <> owner_wallet));
CREATE INDEX held_cards_holder ON personal_pay.held_cards (holder, created_at DESC) WHERE holder <> owner;

-- Whose dollars pay, where whoever signs only holds the card. Null: whoever signs.
ALTER TABLE personal_pay.spends ADD COLUMN card_owner uuid;
ALTER TABLE personal_pay.spends ADD COLUMN card_wallet text CHECK (card_wallet ~ '^0x[0-9a-f]{40}$');
-- Above what the card pays by itself: signed by its holder, and waiting for its owner. Nothing of it can go without the owner's own signature.
ALTER TABLE personal_pay.spends ADD COLUMN ask_signature text;
ALTER TABLE personal_pay.spends ADD COLUMN ask_at timestamptz;
ALTER TABLE personal_pay.spends ADD COLUMN approved boolean NOT NULL DEFAULT false;
ALTER TABLE personal_pay.spends ADD CONSTRAINT spends_shared CHECK (
  (card_owner IS NULL) = (card_wallet IS NULL) AND (card_owner IS NULL OR card IS NOT NULL) AND (ask_at IS NULL) = (ask_signature IS NULL)
  AND (card_owner IS NOT NULL OR (ask_at IS NULL AND NOT approved)) AND (NOT approved OR ask_at IS NOT NULL));
CREATE INDEX spends_asks_owner ON personal_pay.spends (card_owner, ask_at DESC) WHERE ask_at IS NOT NULL;
CREATE INDEX spends_card_owner ON personal_pay.spends (card_owner) WHERE card_owner IS NOT NULL AND outcome IS NULL;

-- The owner's own two words in the dollars themselves: that the contract of the shared cards may take them, and the one right after it that it may not any
-- more, for when the last shared card is over.
CREATE TABLE personal_pay.card_leaves (
  wallet text NOT NULL CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  guard text NOT NULL CHECK (guard ~ '^0x[0-9a-f]{40}$'),
  PRIMARY KEY (wallet, guard),
  on_call text NOT NULL,
  off_call text NOT NULL,
  -- The number of `off_call` among the owner's words. The other one has the number before it.
  off_number numeric(78, 0) NOT NULL,
  settled boolean NOT NULL DEFAULT false,
  sent_at timestamptz,
  -- Which of the two was sent last.
  sent_off boolean NOT NULL DEFAULT false,
  sent_tx text,
  before_tx text
);
