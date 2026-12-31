-- A block in doubt now holds up new orders until somebody can show everything in it. Those that were noted before are asked at once, not hours from now.
UPDATE onchain_desk.doubtful_blocks SET next_ask_at = now();
