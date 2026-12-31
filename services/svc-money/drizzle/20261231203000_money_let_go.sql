-- When whoever keeps the savings said that nobody can hand this run in any more. Its money is free from then on. `ended` stays empty: the network is still
-- looked at until its time is over, and if it moved after all, that is what it says.
ALTER TABLE money.promises ADD COLUMN let_go_at timestamptz CHECK (let_go_at IS NULL OR room = 'save');
