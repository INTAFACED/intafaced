-- One stretch of time of one address. The keys of both tables have the trade or the market before the time, so a stretch read every row of the
-- address.
CREATE INDEX fills_by_time ON trader_record.fills (address, time_ms);
CREATE INDEX funding_by_time ON trader_record.funding (address, time_ms);
