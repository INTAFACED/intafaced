-- Addresses, nonces and hashes are lower-case hex text. Amounts are USDC. Chain times are unix seconds.

CREATE TABLE payout_desk.firms (
  id uuid PRIMARY KEY,
  wallet text NOT NULL UNIQUE CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  wallet_kind text NOT NULL CHECK (wallet_kind IN ('key', 'safe')),
  -- An ordinary wallet: we compute from a signature whose it is, and no node is asked. False for a contract that signs by itself.
  signs_itself boolean NOT NULL,
  name text NOT NULL,
  second_approver text CHECK (second_approver ~ '^0x[0-9a-f]{40}$'),
  max_per_person numeric(38, 18) CHECK (max_per_person > 0),
  max_per_payout numeric(38, 18) CHECK (max_per_payout > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (wallet_kind = 'key' OR second_approver IS NULL),
  CHECK (second_approver <> wallet)
);

CREATE TABLE payout_desk.firm_keys (
  id uuid PRIMARY KEY,
  firm_id uuid NOT NULL REFERENCES payout_desk.firms (id),
  key_hash text NOT NULL UNIQUE,
  -- The last four characters, so that a person can tell one key from another.
  ending text NOT NULL,
  scope text NOT NULL CHECK (scope IN ('session', 'full', 'prepare')),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Whose signature it goes back to. When a Safe removes this owner, the key ends.
  made_by text NOT NULL CHECK (made_by ~ '^0x[0-9a-f]{40}$'),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

CREATE TABLE payout_desk.sign_ins (
  nonce text PRIMARY KEY,
  signer text NOT NULL,
  -- The firm's wallet: the signer, or the Safe the signer is an owner of.
  wallet text NOT NULL,
  message text NOT NULL,
  -- What the signature is for: null signs in and nothing else. Otherwise exactly these settings, which the message spells out.
  settings jsonb,
  expires_at timestamptz NOT NULL,
  used_at timestamptz
);

-- How often somebody asked to sign in, opened a desk or sent an approval that was wrong. `caller` is a mark made with the server's secret, and nothing leads from it back to an
-- address. Rows older than a day are deleted.
CREATE TABLE payout_desk.caller_marks (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  caller text NOT NULL,
  -- `approval_open`: one that is being checked. It becomes `approval` when it was wrong, and goes when it was good.
  what text NOT NULL CHECK (what IN ('sign_in', 'new_desk', 'approval', 'approval_open')),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX caller_marks_recent ON payout_desk.caller_marks (caller, what, at);
CREATE INDEX caller_marks_old ON payout_desk.caller_marks (at);

CREATE TABLE payout_desk.payouts (
  id uuid PRIMARY KEY,
  firm_id uuid NOT NULL REFERENCES payout_desk.firms (id),
  made_with uuid REFERENCES payout_desk.firm_keys (id),
  title text NOT NULL,
  -- The id the contract pays once, whichever version of the list reaches it.
  chain_payout_id text NOT NULL UNIQUE CHECK (chain_payout_id ~ '^0x[0-9a-f]{64}$'),
  version integer NOT NULL DEFAULT 1,
  state text NOT NULL DEFAULT 'draft' CHECK (
    state IN ('draft', 'awaiting_approval', 'approved', 'sending', 'seen', 'paid', 'expired', 'withdrawn', 'closed')
  ),
  -- What it waits for. This and `state` and `final` are worked out in src/domain/decide.ts and written only by settle.ts.
  waiting_for text,
  -- Nothing can change it any more.
  final boolean NOT NULL DEFAULT false,
  withdrawn_at timestamptz,
  approval_code text NOT NULL UNIQUE,
  retry_of uuid REFERENCES payout_desk.payouts (id),
  -- In a final block with this time the contract itself said that this payout was not paid.
  clear_until bigint,
  -- The block that the firm was last told it was paid in.
  told_block text,
  -- Something about it changed while our picture of the chain was not whole. Its state is worked out as soon as it is.
  unsettled boolean NOT NULL DEFAULT false,
  -- How often the chain dropped it after it was reported as paid.
  reopened integer NOT NULL DEFAULT 0,
  -- The contract says paid and the logs did not show it: they are searched from this block on.
  search_from bigint,
  search_after timestamptz NOT NULL DEFAULT now(),
  -- The contract has paid it, and every block since its approval was asked for was searched without a find. When the log last said so.
  -- The search goes on, and this is empty again when it ends.
  not_found_at timestamptz,
  idempotency_key text NOT NULL,
  request_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (firm_id, idempotency_key)
);
CREATE INDEX payouts_by_firm ON payout_desk.payouts (firm_id, created_at DESC);
CREATE UNIQUE INDEX payouts_one_retry ON payout_desk.payouts (retry_of) WHERE state <> 'closed';
CREATE INDEX payouts_unsettled ON payout_desk.payouts (id) WHERE unsettled;
CREATE INDEX payouts_searched ON payout_desk.payouts (search_after) WHERE search_from IS NOT NULL;

-- One list of one payout. Everything the approvers sign is fixed when approval is asked for, and never changes after that.
CREATE TABLE payout_desk.payout_versions (
  payout_id uuid NOT NULL REFERENCES payout_desk.payouts (id),
  version integer NOT NULL CHECK (version > 0),
  people integer NOT NULL,
  total numeric(38, 18) CHECK (total > 0),
  list_hash text CHECK (list_hash ~ '^0x[0-9a-f]{64}$'),
  problems jsonb NOT NULL,
  errors integer NOT NULL,
  warnings integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  requested_at timestamptz,
  requested_with uuid REFERENCES payout_desk.firm_keys (id),
  second_approver text,
  valid_before bigint,
  authorization_nonce text UNIQUE CHECK (authorization_nonce ~ '^0x[0-9a-f]{64}$'),
  -- The block the request was made at. Nothing of this version can be on the chain before it.
  requested_block bigint,
  PRIMARY KEY (payout_id, version),
  CHECK ((errors = 0) = (total IS NOT NULL AND list_hash IS NOT NULL)),
  CHECK (requested_at IS NULL OR (errors = 0 AND valid_before IS NOT NULL AND authorization_nonce IS NOT NULL AND requested_block IS NOT NULL))
);

CREATE TABLE payout_desk.payout_lines (
  payout_id uuid NOT NULL,
  version integer NOT NULL,
  idx integer NOT NULL CHECK (idx >= 0),
  -- Its number in the file it came from, as a spreadsheet counts. For people: a mistake has to be found there.
  line integer NOT NULL CHECK (line > 0),
  name text,
  reference text,
  address_text text NOT NULL,
  amount_text text NOT NULL,
  -- Null when what was written cannot be read. Then the version has an error and can never be approved.
  address text CHECK (address ~ '^0x[0-9a-f]{40}$'),
  amount numeric(38, 18) CHECK (amount > 0),
  -- Pasted or from a file, and not sent by a program. An amount like 1.250 is refused there, because a person may have meant 1250.
  from_file boolean NOT NULL DEFAULT false,
  code text NOT NULL UNIQUE,
  PRIMARY KEY (payout_id, version, idx),
  FOREIGN KEY (payout_id, version) REFERENCES payout_desk.payout_versions (payout_id, version)
);
CREATE INDEX payout_versions_ends ON payout_desk.payout_versions (valid_before) WHERE valid_before IS NOT NULL;
CREATE INDEX payout_lines_by_reference ON payout_desk.payout_lines (payout_id, reference) WHERE reference IS NOT NULL;
CREATE INDEX payout_lines_by_address ON payout_desk.payout_lines (address);

-- The firm's own number for one payment. A row means: this reference is paid, or could still be paid by this payout. It goes only when a
-- final block shows that this payout cannot pay it any more.
CREATE TABLE payout_desk.reference_claims (
  firm_id uuid NOT NULL REFERENCES payout_desk.firms (id),
  reference text NOT NULL,
  payout_id uuid NOT NULL REFERENCES payout_desk.payouts (id),
  PRIMARY KEY (firm_id, reference)
);
CREATE INDEX reference_claims_by_payout ON payout_desk.reference_claims (payout_id);

CREATE TABLE payout_desk.approvals (
  payout_id uuid NOT NULL,
  version integer NOT NULL,
  approver text NOT NULL CHECK (approver ~ '^0x[0-9a-f]{40}$'),
  role text NOT NULL CHECK (role IN ('firm', 'second', 'owner')),
  signature text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (payout_id, version, approver),
  FOREIGN KEY (payout_id, version) REFERENCES payout_desk.payout_versions (payout_id, version)
);

-- One job per approved list.
CREATE TABLE payout_desk.relay_jobs (
  id uuid PRIMARY KEY,
  payout_id uuid NOT NULL,
  version integer NOT NULL,
  firm_id uuid NOT NULL REFERENCES payout_desk.firms (id),
  data text NOT NULL,
  -- Worked out with the payout's state: whether we may send it.
  wanted boolean NOT NULL DEFAULT false,
  -- The Safe asked for more signatures than were given. Everybody has to approve again.
  void boolean NOT NULL DEFAULT false,
  -- Why it was not sent when we last looked.
  refusal text,
  tries integer NOT NULL DEFAULT 0,
  next_try_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (payout_id, version),
  FOREIGN KEY (payout_id, version) REFERENCES payout_desk.payout_versions (payout_id, version)
);
CREATE INDEX relay_jobs_wanted ON payout_desk.relay_jobs (next_try_at) WHERE wanted;

CREATE TABLE payout_desk.relayer_accounts (
  address text PRIMARY KEY,
  -- How many transactions the account had sent when we began with it, proven at a block of ours. Our own first one gets this number, and
  -- from then on our own list decides.
  first bigint NOT NULL,
  -- How many the account had sent at one of the newest blocks, proven there. Once that block is final, every number below it is used up. Asked
  -- while the block was new, because an ordinary node has long forgotten it later.
  seen_count bigint,
  seen_number bigint,
  seen_hash text,
  CHECK (num_nulls(seen_count, seen_number, seen_hash) IN (0, 3))
);

-- The exact bytes, stored before they are sent, and what the chain shows of them now. Several rows with one `relayer_nonce` are one
-- transaction with a raised fee, or an empty one in place of one that is no longer wanted.
CREATE TABLE payout_desk.relay_transactions (
  tx_hash text PRIMARY KEY,
  job_id uuid NOT NULL REFERENCES payout_desk.relay_jobs (id),
  relayer text NOT NULL REFERENCES payout_desk.relayer_accounts (address),
  relayer_nonce bigint NOT NULL,
  raw text NOT NULL,
  gas bigint NOT NULL,
  max_fee numeric(40) NOT NULL,
  priority_fee numeric(40) NOT NULL,
  -- It moves nothing and only uses up the number.
  empty boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  -- From the receipt, and empty again when the chain drops the block.
  block_number bigint,
  block_hash text,
  -- That block was old enough once. This stays as long as the transaction is in it.
  counted boolean NOT NULL DEFAULT false,
  succeeded boolean,
  -- In wei.
  cost numeric(40) NOT NULL DEFAULT 0,
  -- It failed on the chain, and its job waits longer because of it.
  noted boolean NOT NULL DEFAULT false,
  -- Its fate is final.
  settled boolean NOT NULL DEFAULT false,
  -- The time of the block it landed in, by the chain's own clock. Its fee counts for the day that begins there, and not for the one in which it
  -- was written down: the relayer can be off for longer than a day in between.
  landed_at bigint,
  -- The time of the final block at which it was over without having been seen in a block. For a day after that its receipt is still asked for;
  -- then this is empty again, and the log has named the transaction.
  ended_at bigint
);
CREATE INDEX relay_transactions_nonce ON payout_desk.relay_transactions (relayer, relayer_nonce);
CREATE INDEX relay_transactions_unsettled ON payout_desk.relay_transactions (created_at) WHERE NOT settled;
CREATE INDEX relay_transactions_landed ON payout_desk.relay_transactions (landed_at);
CREATE INDEX relay_transactions_ended ON payout_desk.relay_transactions (ended_at) WHERE block_number IS NULL;
CREATE INDEX relay_transactions_by_job ON payout_desk.relay_transactions (job_id);

-- What the chain shows now. The contract pays a payout once, so there is at most one row for each. When blocks are replaced, so are
-- these rows. `version` is null when the firm's wallet had the contract pay another list under this payout's number.
CREATE TABLE payout_desk.landings (
  payout_id uuid PRIMARY KEY REFERENCES payout_desk.payouts (id),
  version integer,
  tx_hash text NOT NULL,
  block_number bigint NOT NULL,
  block_hash text NOT NULL,
  block_time bigint NOT NULL,
  log_index integer NOT NULL,
  submitted_by text NOT NULL,
  taken numeric(38, 18) NOT NULL,
  paid numeric(38, 18) NOT NULL,
  returned numeric(38, 18) NOT NULL,
  returned_people integer NOT NULL,
  gas bigint NOT NULL,
  -- In wei.
  cost numeric(40) NOT NULL,
  -- The block at which the contract itself said that it has paid this. Without it the logs alone say so, and that is not enough for "paid".
  -- It is final once this block is final as well.
  vouched_number bigint,
  vouched_hash text,
  -- The contract said that it has not paid this, although the logs show it. Then nothing is certain.
  disputed boolean NOT NULL DEFAULT false,
  CHECK ((vouched_number IS NULL) = (vouched_hash IS NULL)),
  CHECK (taken = paid + returned),
  FOREIGN KEY (payout_id, version) REFERENCES payout_desk.payout_versions (payout_id, version)
);
CREATE INDEX landings_by_block ON payout_desk.landings (block_number);

CREATE TABLE payout_desk.landing_lines (
  payout_id uuid NOT NULL REFERENCES payout_desk.landings (payout_id) ON DELETE CASCADE,
  idx integer NOT NULL,
  outcome text NOT NULL CHECK (outcome IN ('paid', 'returned')),
  log_index integer NOT NULL,
  PRIMARY KEY (payout_id, idx)
);

CREATE TABLE payout_desk.scan_cursor (
  chain_id integer PRIMARY KEY,
  -- What was paid through another contract would look unpaid here, so the service refuses to start with another one.
  contract text NOT NULL,
  head_number bigint NOT NULL,
  head_hash text NOT NULL,
  head_time bigint NOT NULL,
  -- Everything up to the newest block is read. Not so between two steps of a long round, and then nothing is decided.
  whole boolean NOT NULL,
  -- Old enough to say "paid".
  counted_number bigint NOT NULL,
  -- Nothing can replace this one any more. It never moves back.
  final_number bigint NOT NULL,
  final_hash text NOT NULL,
  final_time bigint NOT NULL,
  -- The time of the last block that was read only once, because we were away while it became final. The contract is asked about every payout
  -- that could have been sent by then.
  read_once bigint NOT NULL DEFAULT 0,
  -- Why everything stands still: a block that was final is gone. Only a person takes this away, see README.md.
  stopped text
);

-- The newest block of every round since the final one: to find how far back a reorganisation goes, and which block is old enough to count.
CREATE TABLE payout_desk.scan_checkpoints (
  chain_id integer NOT NULL,
  block_number bigint NOT NULL,
  block_hash text NOT NULL,
  block_time bigint NOT NULL,
  PRIMARY KEY (chain_id, block_number)
);

-- What has become of each transaction. Of those with the same account number only one can land, and none before an earlier number is used.
CREATE VIEW payout_desk.relay_status AS
SELECT t.*,
  CASE
    WHEN t.counted THEN CASE WHEN t.succeeded THEN 'succeeded' ELSE 'reverted' END
    WHEN t.block_number IS NOT NULL THEN 'mined'
    WHEN t.settled OR EXISTS (
      SELECT 1 FROM payout_desk.relay_transactions o
      WHERE o.relayer = t.relayer AND o.relayer_nonce >= t.relayer_nonce AND o.counted
    ) THEN 'replaced'
    ELSE 'open'
  END AS status
FROM payout_desk.relay_transactions t;

CREATE TABLE payout_desk.webhook_endpoints (
  id uuid PRIMARY KEY,
  firm_id uuid NOT NULL REFERENCES payout_desk.firms (id),
  url text NOT NULL,
  -- Whose sign-in it goes back to. It stays when that person's keys end, so the firm has to see it.
  made_by text NOT NULL CHECK (made_by ~ '^0x[0-9a-f]{40}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- Nothing goes there any more. The same address added again is a new one, with a new secret.
  removed_at timestamptz
);
CREATE UNIQUE INDEX webhook_endpoints_in_use ON payout_desk.webhook_endpoints (firm_id, url) WHERE removed_at IS NULL;

CREATE TABLE payout_desk.webhook_events (
  event_id text PRIMARY KEY,
  firm_id uuid NOT NULL REFERENCES payout_desk.firms (id),
  type text NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- What still has to reach which address. Written in the same transaction as the change it reports.
CREATE TABLE payout_desk.webhook_outbox (
  id uuid PRIMARY KEY,
  event_id text NOT NULL REFERENCES payout_desk.webhook_events (event_id),
  endpoint_id uuid NOT NULL REFERENCES payout_desk.webhook_endpoints (id),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'delivered', 'failed')),
  tries_left integer NOT NULL,
  next_try_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, endpoint_id)
);
CREATE INDEX webhook_outbox_pending ON payout_desk.webhook_outbox (next_try_at) WHERE state = 'pending';

CREATE TABLE payout_desk.webhook_deliveries (
  event_id text NOT NULL,
  endpoint_id uuid NOT NULL,
  attempt integer NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status integer,
  -- One of the names in the contract package, and the same in words.
  error_code text,
  error text,
  PRIMARY KEY (event_id, endpoint_id, attempt),
  FOREIGN KEY (event_id, endpoint_id) REFERENCES payout_desk.webhook_outbox (event_id, endpoint_id)
);
