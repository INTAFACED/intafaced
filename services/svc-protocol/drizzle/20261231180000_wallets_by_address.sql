-- Whose wallet signed a call, asked right before the call is handed in.
CREATE INDEX "embedded_wallets_address_idx" ON "protocol"."embedded_wallets" (lower("address"));
CREATE INDEX "second_wallets_address_idx" ON "protocol"."second_wallets" (lower("address"));
CREATE INDEX "venue_wallet_connections_address_idx" ON "protocol"."venue_wallet_connections" (lower("address"));
