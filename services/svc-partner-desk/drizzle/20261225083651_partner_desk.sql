CREATE TABLE partner_desk.auth_challenges (
  nonce       text PRIMARY KEY,
  address     text NOT NULL CHECK (address ~ '^0x[0-9a-f]{40}$'),
  message     text NOT NULL,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);

CREATE TABLE partner_desk.sessions (
  token_hash  text PRIMARY KEY,
  address     text NOT NULL CHECK (address ~ '^0x[0-9a-f]{40}$'),
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz NOT NULL
);

CREATE TABLE partner_desk.desks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  leader      text NOT NULL CHECK (leader ~ '^0x[0-9a-f]{40}$'),
  name        text NOT NULL,
  status      text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  invite_code text NOT NULL UNIQUE,
  -- On the venue's clock, like every fill: where the desk's first statement starts.
  created_ms  bigint NOT NULL,
  UNIQUE (leader, name)
);

-- The builder address is part of the split: an order pays the builder that was set when its split was made.
CREATE TABLE partner_desk.desk_splits (
  desk_id       uuid NOT NULL REFERENCES partner_desk.desks (id),
  version       integer NOT NULL CHECK (version > 0),
  builder       text NOT NULL CHECK (builder ~ '^0x[0-9a-f]{40}$'),
  fee_tenths_bp integer NOT NULL CHECK (fee_tenths_bp BETWEEN 1 AND 100),
  created_at    timestamptz NOT NULL DEFAULT now(),
  -- From when this split applied, on the venue's clock. NULL: `created_at` is used.
  since_ms      bigint,
  PRIMARY KEY (desk_id, version)
);

CREATE TABLE partner_desk.desk_split_recipients (
  desk_id   uuid NOT NULL,
  version   integer NOT NULL,
  position  integer NOT NULL CHECK (position BETWEEN 0 AND 4),
  address   text NOT NULL CHECK (address ~ '^0x[0-9a-f]{40}$'),
  share     integer NOT NULL CHECK (share BETWEEN 1 AND 100000),
  PRIMARY KEY (desk_id, version, position),
  UNIQUE (desk_id, version, address),
  FOREIGN KEY (desk_id, version) REFERENCES partner_desk.desk_splits (desk_id, version)
);

CREATE FUNCTION partner_desk.refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% rows are never changed', TG_TABLE_NAME;
END $$;
CREATE TRIGGER desk_splits_fixed BEFORE UPDATE OR DELETE ON partner_desk.desk_splits
  FOR EACH ROW EXECUTE FUNCTION partner_desk.refuse_change();
CREATE TRIGGER desk_split_recipients_fixed BEFORE UPDATE OR DELETE ON partner_desk.desk_split_recipients
  FOR EACH ROW EXECUTE FUNCTION partner_desk.refuse_change();

CREATE TABLE partner_desk.members (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  desk_id                uuid NOT NULL REFERENCES partner_desk.desks (id),
  account                text NOT NULL CHECK (account ~ '^0x[0-9a-f]{40}$'),
  agreed_max_tenths_bp   integer NOT NULL CHECK (agreed_max_tenths_bp BETWEEN 1 AND 100),
  joined_at              timestamptz NOT NULL DEFAULT now(),
  left_at                timestamptz,
  -- The exact terms a member said yes to, and what the venue last said it holds for them.
  accepted_version       integer NOT NULL,
  venue_max_tenths_bp    integer,
  -- When that maximum was read. NULL: it has to be read again before the next order.
  venue_max_read_ms      bigint,
  CONSTRAINT members_accepted_split FOREIGN KEY (desk_id, accepted_version) REFERENCES partner_desk.desk_splits (desk_id, version)
);
CREATE UNIQUE INDEX members_one_active_desk ON partner_desk.members (account) WHERE left_at IS NULL;
CREATE INDEX members_by_desk ON partner_desk.members (desk_id);

-- Per trading account: the last nonce given out, and how far its fills have been read (both on the venue's clock).
CREATE TABLE partner_desk.accounts (
  account         text PRIMARY KEY,
  last_nonce      bigint NOT NULL DEFAULT 0,
  fills_read_to   bigint NOT NULL DEFAULT 0,
  -- Everything up to this moment on the venue's clock has been read, without a hole.
  fills_synced_to bigint NOT NULL DEFAULT 0,
  -- When this account's fills were last read from its oldest open order on.
  deep_read_ms    bigint NOT NULL DEFAULT 0,
  -- The venue's clock at the last look at the trades of this account that may count for the next column.
  look_ms         bigint,
  -- Every trade of this account up to here is stored: two looks agree on it, further apart than an answer can be old.
  agreed_to_ms    bigint
);

-- API wallets the venue once confirmed for an account. Asking costs a large part of the shared limit, so it is asked once.
CREATE TABLE partner_desk.account_signers (
  account       text NOT NULL,
  signer        text NOT NULL,
  confirmed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account, signer)
);

CREATE TABLE partner_desk.fee_approvals (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id      uuid NOT NULL REFERENCES partner_desk.members (id),
  desk_id        uuid NOT NULL REFERENCES partner_desk.desks (id),
  account        text NOT NULL,
  kind           text NOT NULL CHECK (kind IN ('approve', 'withdraw')),
  builder        text NOT NULL,
  max_tenths_bp  integer NOT NULL CHECK (max_tenths_bp BETWEEN 0 AND 100),
  nonce          bigint NOT NULL,
  wallet_chain   text NOT NULL,
  body           text,
  state          text NOT NULL DEFAULT 'prepared' CHECK (state IN ('prepared', 'sent', 'confirmed', 'rejected', 'replaced')),
  detail         text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  -- As in `order_intents`.
  told_unsent    integer NOT NULL DEFAULT 0,
  -- When it was sent for the first time, on the exchange's clock. Until answers can no longer be from before that, one that does not show it
  -- says nothing.
  sent_ms        bigint,
  UNIQUE (account, nonce)
);
CREATE UNIQUE INDEX fee_approvals_one_current ON partner_desk.fee_approvals (account) WHERE state IN ('prepared', 'sent');

-- The order in which we asked the venue things, whatever any clock says. A fill that was stored under a lower number than the one a reading
-- began with had happened before that reading. A reading takes one more when it is over, and an order one before anybody has the bytes that
-- can be sent.
CREATE SEQUENCE partner_desk.look_no;

CREATE TABLE partner_desk.order_intents (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account          text NOT NULL CHECK (account ~ '^0x[0-9a-f]{40}$'),
  idempotency_key  text NOT NULL,
  request_hash     text NOT NULL,
  member_id        uuid NOT NULL REFERENCES partner_desk.members (id),
  desk_id          uuid NOT NULL,
  split_version    integer NOT NULL,
  cloid            text NOT NULL UNIQUE CHECK (cloid ~ '^0x[0-9a-f]{32}$'),
  coin             text NOT NULL,
  side             text NOT NULL CHECK (side IN ('buy', 'sell')),
  size             numeric(38,18) NOT NULL CHECK (size > 0),
  limit_price      numeric(38,18) NOT NULL CHECK (limit_price > 0),
  tif              text NOT NULL CHECK (tif IN ('Gtc', 'Ioc', 'Alo')),
  reduce_only      boolean NOT NULL,
  nonce            bigint NOT NULL,
  expires_after    bigint NOT NULL,
  action_json      text NOT NULL,
  digest           text NOT NULL,
  signer           text,
  signed_body      text,
  state            text NOT NULL DEFAULT 'prepared'
                   CHECK (state IN ('prepared', 'signed', 'sent', 'unconfirmed', 'open', 'filled', 'canceled', 'rejected', 'not_placed')),
  attempts         integer NOT NULL DEFAULT 0,
  venue_order_id   text,
  venue_says       text,
  filled_size      numeric(38,18) NOT NULL DEFAULT 0,
  -- When the venue finished the order, on its clock.
  finished_ms      bigint,
  -- Nothing more can come from the venue for this order, and everything that came is stored.
  settled          boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),

  prepared_ms      bigint NOT NULL,
  prepared_no      bigint,
  -- The venue's clock just before our first send. NULL: it was never sent from here.
  submitted_ms     bigint,
  -- How often somebody was told that nothing of this was sent. People act on that sentence, so it has to stay true: an attempt that began
  -- before it was said, also in another copy of the service, can no longer store its signature, and without that nothing leaves.
  told_unsent      integer NOT NULL DEFAULT 0,

  -- The venue's answer to our send: the size it named, how much of it traded at once, its place in the order in which we asked, and the time.
  answered_size    numeric(38,18),
  answered_no      bigint,
  answered_ms      bigint,
  -- The largest filled size the venue ever named for an order. A smaller one after that is an old answer.
  venue_filled     numeric(38,18) NOT NULL DEFAULT 0,
  -- Since when, on the venue's clock, the venue says that more of an order traded than it lists, and how much is missing. NULL: nothing is.
  unlisted_since_ms bigint,
  unlisted_size    numeric(38,18),
  -- Reduce-only, long over, and the venue's size and its fills still do not explain each other. Never called complete.
  size_unsure      boolean NOT NULL DEFAULT false,
  -- When all trades of the market first joined up with the positions the venue named. Complete when they still do later.
  joined_ms        bigint,

  -- An order is only called not placed after two full looks at the venue, and it is still watched after that.
  absent_since_ms  bigint,
  -- When a full search after the deadline last found no trace of it.
  absent_ms        bigint,
  taken_back_ms    bigint,
  -- When the venue last answered about this order, on its clock.
  checked_ms       bigint,
  checked_at       timestamptz,
  look_again_at    timestamptz,
  looks            integer NOT NULL DEFAULT 0,
  -- What speaks against "not placed" although no list of the venue shows the order, since when, and when it was last seen. 'unclear': the
  -- trades can be all there were, and it can be otherwise just as well. 'wallet': the API wallet that signed belongs to somebody else now, so
  -- the order can be in an account that nobody looked at.
  contradiction    text CHECK (contradiction IN ('open', 'position', 'hole', 'unclear', 'wallet')),
  contradicted_since_ms bigint,
  contradicted_at_ms    bigint,
  -- The position the venue named just before the order was sent, and the moment it is about.
  position_before    numeric(38,18),
  position_before_ms bigint,
  -- What the account held after that while nobody knew whether the order had arrived. One row for each time it stayed the same: from, to,
  -- position. One that does not fit speaks for the order.
  positions_seen     jsonb NOT NULL DEFAULT '[]',

  UNIQUE (account, idempotency_key),
  UNIQUE (account, nonce),
  FOREIGN KEY (desk_id, split_version) REFERENCES partner_desk.desk_splits (desk_id, version),
  CHECK (state NOT IN ('signed', 'sent') OR signed_body IS NOT NULL)
);
CREATE INDEX order_intents_unsettled ON partner_desk.order_intents (account) WHERE NOT settled;
CREATE INDEX order_intents_by_desk ON partner_desk.order_intents (desk_id);
CREATE INDEX order_intents_look_again ON partner_desk.order_intents (look_again_at) WHERE look_again_at IS NOT NULL;

-- What was agreed and signed never changes, whatever happens to the order.
CREATE FUNCTION partner_desk.order_intent_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.account, OLD.idempotency_key, OLD.request_hash, OLD.desk_id, OLD.split_version, OLD.cloid, OLD.nonce, OLD.expires_after, OLD.action_json, OLD.digest)
     IS DISTINCT FROM
     (NEW.account, NEW.idempotency_key, NEW.request_hash, NEW.desk_id, NEW.split_version, NEW.cloid, NEW.nonce, NEW.expires_after, NEW.action_json, NEW.digest)
  THEN RAISE EXCEPTION 'order_intents: the agreed order is never changed'; END IF;
  IF OLD.signed_body IS NOT NULL AND NEW.signed_body IS DISTINCT FROM OLD.signed_body
  THEN RAISE EXCEPTION 'order_intents: the signed bytes are never changed'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER order_intents_guard BEFORE UPDATE ON partner_desk.order_intents
  FOR EACH ROW EXECUTE FUNCTION partner_desk.order_intent_guard();

-- The venue: "For a globally unique trade id, use (block_time, coin, tid)". A tid alone can repeat across coins.
CREATE TABLE partner_desk.fills (
  account        text NOT NULL,
  filled_ms      bigint NOT NULL,
  coin           text NOT NULL,
  tid            text NOT NULL,
  order_id       uuid NOT NULL REFERENCES partner_desk.order_intents (id),
  side           text NOT NULL CHECK (side IN ('buy', 'sell')),
  price          numeric(38,18) NOT NULL,
  size           numeric(38,18) NOT NULL,
  fee            numeric(38,18) NOT NULL,
  builder_fee    numeric(38,18) NOT NULL CHECK (builder_fee >= 0),
  -- A member can send another order under our id, with a fee in another token. It is stored, with no app fee.
  fee_token      text NOT NULL,
  -- True when this fill brought the position to zero: a reduce-only order can fill no further.
  closes_position boolean NOT NULL DEFAULT false,
  -- NULL: then only its time says where it belongs.
  seen_no        bigint,
  -- At the latest when it happened, on the venue's clock: the moment we saw it.
  seen_ms        bigint,
  -- The position just before this fill.
  start_position numeric(38,18),
  PRIMARY KEY (account, filled_ms, coin, tid)
);
CREATE INDEX fills_by_order ON partner_desk.fills (order_id);

-- A millisecond with more fills than the venue hands out.
CREATE TABLE partner_desk.fill_gaps (
  account  text NOT NULL,
  at_ms    bigint NOT NULL,
  seen_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account, at_ms)
);

CREATE TABLE partner_desk.fee_shares (
  account     text NOT NULL,
  filled_ms   bigint NOT NULL,
  coin        text NOT NULL,
  tid         text NOT NULL,
  recipient   text NOT NULL,
  role        text NOT NULL CHECK (role IN ('recipient', 'intafaced')),
  share       integer NOT NULL CHECK (share BETWEEN 0 AND 100000),
  amount      numeric(38,18) NOT NULL CHECK (amount >= 0),
  PRIMARY KEY (account, filled_ms, coin, tid, recipient),
  FOREIGN KEY (account, filled_ms, coin, tid) REFERENCES partner_desk.fills (account, filled_ms, coin, tid)
);
CREATE INDEX fee_shares_by_recipient ON partner_desk.fee_shares (recipient, filled_ms);

-- Money rule: for every fill, the shares add up to exactly the app fee the venue charged.
CREATE FUNCTION partner_desk.shares_equal_fee() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE charged numeric; shared numeric;
BEGIN
  SELECT builder_fee INTO charged FROM partner_desk.fills
    WHERE account = NEW.account AND filled_ms = NEW.filled_ms AND coin = NEW.coin AND tid = NEW.tid;
  SELECT coalesce(sum(amount), 0) INTO shared FROM partner_desk.fee_shares
    WHERE account = NEW.account AND filled_ms = NEW.filled_ms AND coin = NEW.coin AND tid = NEW.tid;
  IF shared <> charged THEN RAISE EXCEPTION 'fee_shares: shares % do not equal the fee %', shared, charged; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fills_shares_equal_fee AFTER INSERT OR UPDATE ON partner_desk.fills
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION partner_desk.shares_equal_fee();
CREATE CONSTRAINT TRIGGER fee_shares_equal_fee AFTER INSERT OR UPDATE ON partner_desk.fee_shares
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION partner_desk.shares_equal_fee();

-- One reading of the venue's running total for an address. Both times are the venue's clock, around the read. The numbers are from `look_no`.
CREATE TABLE partner_desk.accrual_readings (
  recipient        text NOT NULL,
  read_at          bigint NOT NULL,
  read_started     bigint NOT NULL,
  builder_rewards  numeric(38,18) NOT NULL,
  begun_no         bigint,
  ended_no         bigint,
  PRIMARY KEY (recipient, read_at),
  CHECK (read_started <= read_at)
);

-- A closed statement is never changed. If it turns out wrong, a new version is added and the old one stays.
CREATE TABLE partner_desk.statements (
  desk_id    uuid NOT NULL REFERENCES partner_desk.desks (id),
  period     text NOT NULL,
  version    integer NOT NULL DEFAULT 1 CHECK (version > 0),
  from_ms    bigint NOT NULL,
  to_ms      bigint NOT NULL,
  state      text NOT NULL CHECK (state IN ('closing', 'closed')),
  result     text,
  body       jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  closed_at  timestamptz,
  PRIMARY KEY (desk_id, period, version),
  CHECK (state = 'closing' OR (body IS NOT NULL AND result IS NOT NULL AND closed_at IS NOT NULL))
);
CREATE FUNCTION partner_desk.statement_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.state = 'closed' THEN RAISE EXCEPTION 'statements: a closed statement is never changed'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER statements_guard BEFORE UPDATE OR DELETE ON partner_desk.statements
  FOR EACH ROW EXECUTE FUNCTION partner_desk.statement_guard();

-- When a closed statement is worked out again. NULL: only when a late fill asks for it.
CREATE TABLE partner_desk.statement_checks (
  desk_id  uuid NOT NULL REFERENCES partner_desk.desks (id),
  period   text NOT NULL,
  from_ms  bigint NOT NULL,
  to_ms    bigint NOT NULL,
  next_at  timestamptz,
  looks    integer NOT NULL DEFAULT 0,
  -- How often a trade was stored that can change this statement. Whoever works a statement out reads it at the start and compares it at the
  -- end: if it moved in between, the statement does not hold that trade, and it is worked out again.
  stirred  bigint NOT NULL DEFAULT 0,
  -- The last reading that a closed statement is judged by. A trade from before it wakes the statement up, also when it is dated after its
  -- end. NULL: it is not closed yet.
  reach_ms bigint,
  PRIMARY KEY (desk_id, period)
);

-- The leaders the owner named as early ones, from the moment their time began. What they were promised is written down here once, so a later
-- change of the settings, or of the list of names, does not touch it.
CREATE TABLE partner_desk.early_leaders (
  leader      text PRIMARY KEY CHECK (leader ~ '^0x[0-9a-f]{40}$'),
  -- On the venue's clock, like every desk.
  since_ms    bigint NOT NULL,
  until_ms    bigint NOT NULL CHECK (until_ms > since_ms),
  share       integer NOT NULL CHECK (share BETWEEN 1 AND 100000),
  later_share integer NOT NULL CHECK (later_share BETWEEN 1 AND share),
  -- Set once every desk of this leader was brought down to the later share.
  ended_ms    bigint CHECK (ended_ms >= until_ms)
);
CREATE FUNCTION partner_desk.early_leader_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.ended_ms IS NOT NULL
     OR (NEW.leader, NEW.since_ms, NEW.until_ms, NEW.share, NEW.later_share) IS DISTINCT FROM (OLD.leader, OLD.since_ms, OLD.until_ms, OLD.share, OLD.later_share) THEN
    RAISE EXCEPTION 'an early leader keeps what was promised';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER early_leaders_fixed BEFORE UPDATE OR DELETE ON partner_desk.early_leaders
  FOR EACH ROW EXECUTE FUNCTION partner_desk.early_leader_guard();
CREATE INDEX early_leaders_running ON partner_desk.early_leaders (until_ms) WHERE ended_ms IS NULL;

-- One count of the exchange's requests for all copies of the service, and across a crash. Points are taken before a question is asked, with the
-- most that it can cost. When its answer is there, the row gets what it did cost, and that moment: Hyperliquid counted it at the latest then.
-- One whose answer never came counts as if it had arrived as late as a question can.
CREATE TABLE partner_desk.request_blocks (
  id       bigserial PRIMARY KEY,
  taken_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  points   integer NOT NULL CHECK (points > 0),
  answered boolean NOT NULL DEFAULT false
);
CREATE INDEX request_blocks_by_time ON partner_desk.request_blocks (taken_at);
CREATE FUNCTION partner_desk.take_points(want integer, most integer) RETURNS TABLE (taken bigint, retry_ms integer) LANGUAGE plpgsql AS $$
DECLARE
  spent integer;
BEGIN
  -- One after the other, so that no two copies take the last room together.
  PERFORM pg_advisory_xact_lock(hashtext('partner_desk.request_blocks'));
  -- When the clock of the database was ahead and is set right, the rows from before lie in the future. They count as if taken now.
  UPDATE partner_desk.request_blocks b SET taken_at = clock_timestamp() WHERE b.taken_at > clock_timestamp() + interval '1 second';
  DELETE FROM partner_desk.request_blocks WHERE taken_at < clock_timestamp() - interval '10 minutes';
  SELECT coalesce(sum(points), 0) INTO spent FROM partner_desk.request_blocks b
    WHERE b.taken_at > clock_timestamp() - CASE WHEN b.answered THEN interval '61 seconds' ELSE interval '75 seconds' END;
  IF spent + want <= most THEN
    INSERT INTO partner_desk.request_blocks (taken_at, points) VALUES (clock_timestamp(), want) RETURNING id INTO taken;
    RETURN NEXT;
    RETURN;
  END IF;
  -- When enough of it is over a minute old.
  SELECT greatest(1, ceil(extract(epoch FROM min(x.over_at) - clock_timestamp()) * 1000))::integer INTO retry_ms FROM (
    SELECT o.over_at, sum(o.points) OVER (ORDER BY o.over_at, o.id) AS gone FROM (
      SELECT b.id, b.points, b.taken_at + CASE WHEN b.answered THEN interval '61 seconds' ELSE interval '75 seconds' END AS over_at FROM partner_desk.request_blocks b
    ) o WHERE o.over_at > clock_timestamp()
  ) x WHERE x.gone >= spent + want - most;
  retry_ms := coalesce(retry_ms, 61000);
  RETURN NEXT;
END $$;
