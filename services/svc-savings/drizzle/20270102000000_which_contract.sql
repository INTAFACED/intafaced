-- Which of our contracts somebody signed for. Each holds only what was signed for it, so a plan stays with its own, and the next one they sign is for the
-- newest. Empty: our first one.
ALTER TABLE savings.plans ADD COLUMN savings text CHECK (savings ~ '^0x[0-9a-f]{40}$');
