-- When we first saw it collected, so that whoever opens a used link again reads when that was. Empty for links that were collected before this.
ALTER TABLE personal_pay.links ADD COLUMN collected_at timestamptz;
