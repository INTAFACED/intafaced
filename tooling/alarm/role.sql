-- The alarm's own way into the database: these columns to read, and nothing else. Run by tooling/host/host.mjs after the migrations, at
-- every new version again. :'password' is the host's.
SELECT 'CREATE ROLE watcher LOGIN' WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'watcher') \gexec
ALTER ROLE watcher PASSWORD :'password' CONNECTION LIMIT 3;
ALTER ROLE watcher SET default_transaction_read_only = on;
ALTER ROLE watcher SET statement_timeout = '4s';
REVOKE ALL ON SCHEMA public FROM watcher;
GRANT USAGE ON SCHEMA trade, notify, identity, bank TO watcher;
GRANT SELECT (signature, last_outcome, signed_at) ON trade.user_venue_actions TO watcher;
GRANT SELECT (status, unprotected, updated_at) ON trade.user_venue_entry_exits TO watcher;
-- Not "says": it holds our sums.
GRANT SELECT (kind, looks, since) ON trade.own_money_troubles TO watcher;
GRANT SELECT (user_id, address, sign_in) ON notify.push_devices TO watcher;
-- A phone hears for the sign-in it is in, and ends with it (services/svc-notify/src/device-hearing.ts).
GRANT SELECT (user_id, family_id, revoked, expires_at) ON identity.sessions TO watcher;
-- Not whose it is, and nothing of what was checked.
GRANT SELECT (unreadable_since) ON identity.trading_checks TO watcher;
-- Not "says" and "ref": they name a payment.
GRANT SELECT (id, kind, at_ms, ended_ms) ON bank.shop_alarms TO watcher;
