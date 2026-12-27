-- In practice alone: the six people who aren't real, whom a leader lets in to see a full group. The number is their place in the set. A place
-- is taken once and for good in each group, so a second set finds no room, whoever asks for it and from how many windows. NULL: a real person.
ALTER TABLE partner_desk.members
  ADD COLUMN made_up smallint CHECK (made_up > 0);
CREATE UNIQUE INDEX members_one_made_up_set ON partner_desk.members (desk_id, made_up);
-- Those who came in before this. Only the page's own code ever gave an order this key. One of each set never orders, and a set that was cut
-- off can leave one more behind: whoever joined within seconds after a made-up one and never made an order.
UPDATE partner_desk.members m SET made_up = n.place
FROM (
  SELECT x.id, row_number() OVER (PARTITION BY x.desk_id ORDER BY x.joined_at, x.id) AS place
  FROM partner_desk.members x
  WHERE EXISTS (SELECT 1 FROM partner_desk.order_intents o WHERE o.member_id = x.id AND o.idempotency_key LIKE 'order:%:the-only-one')
     OR (NOT EXISTS (SELECT 1 FROM partner_desk.order_intents o WHERE o.member_id = x.id)
         AND EXISTS (SELECT 1 FROM partner_desk.members y JOIN partner_desk.order_intents o ON o.member_id = y.id
                     WHERE y.desk_id = x.desk_id AND o.idempotency_key LIKE 'order:%:the-only-one'
                       AND x.joined_at BETWEEN y.joined_at AND y.joined_at + interval '15 seconds'))
) n
WHERE n.id = m.id;
