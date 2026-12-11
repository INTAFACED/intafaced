import { createHash } from 'node:crypto';

export const RETRUST_DONE_FILE = 'trusted-device-retrust.json';

export function retrustDecision({ publicOrigin, durable, done }) {
  if (publicOrigin || durable) return 'public';
  return done ? 'done' : 'run';
}

const RETRUST_LABEL = 'LOCAL TEST browser (account from before the new-device check)';

const SCHEMA = /^[a-z][a-z0-9_]*$/;

const DEVICE_KEY = /^[A-Za-z0-9_-]{32,128}$/;

export function retrustOldTestAccountsSql(deviceKey, schema = 'identity') {
  if (typeof deviceKey !== 'string' || !DEVICE_KEY.test(deviceKey)) throw new Error('retrust: not a device key');
  if (!SCHEMA.test(schema)) throw new Error(`retrust: not a schema name: ${schema}`);
  const hash = createHash('sha256').update(deviceKey).digest('hex');
  return `INSERT INTO "${schema}".trusted_devices (user_id, device_key_hash, label, trusted_by)
SELECT u.id, '${hash}', '${RETRUST_LABEL}', 'sign-in' FROM "${schema}".users u
WHERE NOT EXISTS (SELECT 1 FROM "${schema}".trusted_devices d WHERE d.user_id = u.id)
RETURNING user_id`;
}
