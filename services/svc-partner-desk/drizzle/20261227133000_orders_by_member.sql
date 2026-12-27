-- Whether a member sent an order after their approval was last read: `readOldMaximums` asks it for every member, and read every order for it.
CREATE INDEX order_intents_by_member ON partner_desk.order_intents (member_id, submitted_ms);
