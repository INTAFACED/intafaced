SET LOCAL search_path TO strategy_lab;

-- The hour of a coin's first funding rate: nobody could trade it here before. It never changes, so it is asked for once, for everybody.
CREATE TABLE coins_began (
  network text NOT NULL,
  coin text NOT NULL,
  first_ms bigint NOT NULL,
  PRIMARY KEY (network, coin)
);

-- What broke on our side has a code of its own now: it is tried again, and it is no try of the person who asked.
UPDATE tests SET failure_code = 'lab.failed'
 WHERE state = 'failed' AND failure_code = 'lab.code_failed'
   AND (failure_detail = 'something broke on our side' OR failure_detail LIKE 'it was started % times and never came to an end');
