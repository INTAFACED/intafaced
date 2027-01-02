-- What of our own money lies in rupiah at the partner that pays shops.
INSERT INTO ledger.assets (id, kind, decimals) VALUES ('IDR', 'fiat', 2) ON CONFLICT (id) DO NOTHING;
