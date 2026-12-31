-- When our service last put one in again that the network had lost. Whoever sent it was told until then that it is still on its way.
ALTER TABLE "protocol"."wallet_sends" ADD COLUMN "again_at" timestamp with time zone;
