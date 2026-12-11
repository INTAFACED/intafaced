-- A stamp keeps the service's integrity read with its position; older stamps have none and are judged by position alone.
ALTER TABLE ops.restore_stamps ADD COLUMN integrity text CHECK (integrity IS NULL OR length(integrity) BETWEEN 1 AND 256);
