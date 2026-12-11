// LOCAL TEST ONLY. An existing state folder after an update (intafaced#6419): accounts made before identity's new-device
// check (I-signin-sessions-07, migration 20261024075857_trusted_devices) never had a trusted device, so with the stack's
// check on every sign-in from its one TEST browser was refused. Production trusts the browsers people already use by
// running with the check off until the owner turns it on (gateDevice in services/svc-identity/src/auth/trusted-devices.ts);
// the stack's start does the same for exactly those accounts: it trusts the TEST browser once, as "sign-in". An account
// that ever had a trusted device (live or removed) is left alone, so a person who removed every device is still asked.
// It runs once per state folder, and never on a stack people reach on a public name (the hosted beta): there the TEST
// browser key is public, so trusting it would let anyone holding an account's password skip the new-device code.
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
