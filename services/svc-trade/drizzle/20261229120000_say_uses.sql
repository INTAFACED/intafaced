-- How many sentences a person had read by the model today (src/say/reader.ts). One row for each person: a new day begins it again, so nothing of
-- earlier days is kept, and no sentence ever is.
CREATE TABLE IF NOT EXISTS trade.say_uses (
  user_id text PRIMARY KEY,
  day date NOT NULL,
  sentences integer NOT NULL CHECK (sentences > 0)
);
