-- Passes of shops that take nothing of ours. What leaves the wallet is a payment in `spends`, under the same id; this is what belongs to the pass.
CREATE TABLE personal_pay.shop_passes (
  id uuid PRIMARY KEY,
  owner text NOT NULL,
  shop text NOT NULL,
  name text NOT NULL,
  -- In whole cents: what had to be paid at the till, what the pass is worth, and how much of it its owner says they have paid with.
  price bigint NOT NULL CHECK (price > 0),
  face bigint NOT NULL CHECK (face > 0),
  used bigint NOT NULL DEFAULT 0 CHECK (used >= 0 AND used <= face),
  word text CHECK (word IN ('made', 'not_made')),
  word_signature text CHECK (word_signature ~ '^0x[0-9a-f]{130}$'),
  -- The code, closed (`src/passes/box.ts`). Gone again when the dollars went back before the supplier's word counted.
  box text CHECK (box IS NULL OR word IS NOT DISTINCT FROM 'made'),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- When its supplier was asked last.
  asked_at timestamptz,
  CHECK ((word IS NULL) = (word_signature IS NULL))
);
CREATE INDEX shop_passes_waiting ON personal_pay.shop_passes (created_at) WHERE word IS NULL;
CREATE INDEX shop_passes_owner ON personal_pay.shop_passes (owner, created_at DESC);

-- The book of the made-up supplier, in practice alone. A real one keeps their own.
CREATE TABLE personal_pay.practice_supplier (
  id text PRIMARY KEY CHECK (id ~ '^0x[0-9a-f]{64}$'),
  shop text NOT NULL,
  made boolean NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
