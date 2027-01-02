-- The first local date is the anchor forever. February never changes a 31st
-- into a 28th for March. Postgres advances a missing hour and takes the later
-- instant for a repeated one. The first instant itself stays as confirmed.
CREATE FUNCTION bank.monthly_due(anchor timestamp, zone_name text, months_after integer)
RETURNS bigint LANGUAGE sql STABLE STRICT AS $$
    SELECT floor(extract(epoch FROM
        ((anchor + make_interval(months => months_after)) AT TIME ZONE zone_name)) * 1000)::bigint
$$;

ALTER TABLE bank.bank_plans
    ADD COLUMN monthly_zone text,
    ADD COLUMN monthly_start timestamp,
    ADD COLUMN monthly_stopped boolean NOT NULL DEFAULT false,
    ADD COLUMN monthly_due_ms bigint,
    ADD CONSTRAINT monthly_bill_shape CHECK (
        (monthly_zone IS NULL AND monthly_start IS NULL AND monthly_due_ms IS NULL AND NOT monthly_stopped)
        OR (monthly_zone IS NOT NULL AND monthly_start IS NOT NULL AND monthly_due_ms IS NOT NULL
            AND cadence='monthly' AND times=1 AND source='bill' AND bill_label IS NOT NULL
            AND minor=debit AND debit <= 500000 AND monthly_due_ms >= first_ms)
    );
CREATE UNIQUE INDEX one_running_bill_name ON bank.bank_plans(user_id,lower(bill_label))
    WHERE monthly_zone IS NOT NULL AND NOT monthly_stopped;
CREATE INDEX monthly_bill_rollover ON bank.bank_plans(monthly_due_ms,id)
    WHERE monthly_zone IS NOT NULL AND NOT monthly_stopped;
