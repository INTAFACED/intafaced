-- Nobody is found by their name before they say so. Whoever switched it on by hand keeps it: that press stands in handle_audit, and was written down
-- from the first day. Whoever never touched it had it on without being asked, and is off from now on.
ALTER TABLE identity.users ALTER COLUMN handle_discoverable SET DEFAULT false;
UPDATE identity.users AS u SET handle_discoverable = false
 WHERE u.handle_discoverable
   AND NOT EXISTS (SELECT 1 FROM identity.handle_audit AS a WHERE a.user_id = u.id AND a.event = 'discoverable_on');
