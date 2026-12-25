import { loadProfile } from '../owner-settings.mjs';

function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/ops.json.`);
  return entry.value;
}

export default ({ c, secrets, dbUrl, urlOf, PORTS, opsOutreachEnv }) => ({
  name: 'ops',
  env: () => ({
    ...c('svc-ops', PORTS.ops),
    DATABASE_URL: dbUrl('svc_ops', secrets),
    OPS_DATABASE_POOL_MAX: process.env.LOCAL_STACK_PG_DURABLE === '1' ? '4' : '1',
    IDENTITY_URL: urlOf('identity'),
    LEDGER_URL: urlOf('ledger'),
    OPS_RECON_ALERT_REPEAT_SECONDS: testValue('OPS_RECON_ALERT_REPEAT_SECONDS'),
    OPS_RESTORE_ARCHIVE_URL: testValue('OPS_RESTORE_ARCHIVE_URL'),
    OPS_RESTORE_TARGET: testValue('OPS_RESTORE_TARGET'),
    BANK_URL: urlOf('bank'),
    PAY_URL: urlOf('pay'),
    ...opsOutreachEnv(),
  }),
});
