-- What is wrong with our own money now: at the exchange, on its way, in our wallet. One row for each thing, gone once it is well.
CREATE TABLE trade.own_money_troubles (
    venue_id text NOT NULL,
    kind text NOT NULL,
    says text NOT NULL,
    since timestamp with time zone DEFAULT now() NOT NULL,
    seen_at timestamp with time zone DEFAULT now() NOT NULL,
    looks integer DEFAULT 1 NOT NULL,
    CONSTRAINT own_money_troubles_pk PRIMARY KEY (venue_id, kind),
    CONSTRAINT own_money_troubles_looks_ck CHECK (looks >= 1)
);
