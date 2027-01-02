-- Somebody wants to pay more with a card that its owner shared than it pays by itself, and the owner hears of it.
ALTER TABLE money.notices DROP CONSTRAINT notices_kind_check;
ALTER TABLE money.notices ADD CONSTRAINT notices_kind_check CHECK (kind IN ('got', 'came_back', 'higher_limit', 'payments_on', 'card_asks'));
