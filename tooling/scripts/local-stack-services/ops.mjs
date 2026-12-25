import { loadProfile } from '../owner-settings.mjs';

function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/ops.json.`);
  return entry.value;
}

const fastRecon = (env = process.env) => env.LOCAL_STACK_FAST_RECON === '1' && env.LOCAL_STACK_PG_DURABLE !== '1';

export default ({ c, secrets, dbUrl, urlOf, PORTS, opsOutreachEnv }) => ({
  name: 'ops',
  env: () => ({
    ...c('svc-ops', PORTS.ops),
    DATABASE_URL: dbUrl('svc_ops', secrets),
    OPS_DATABASE_POOL_MAX: process.env.LOCAL_STACK_PG_DURABLE === '1' ? '4' : '1',
    IDENTITY_URL: urlOf('identity'),
    LEDGER_URL: urlOf('ledger'),
    ...(fastRecon() ? { OPS_RECON_POLL_MS: '500', OPS_RELAY_POLL_MS: '500' } : {}),
    OPS_HOME_WORK_LIST_CAP: testValue('OPS_HOME_WORK_LIST_CAP'),
    OPS_HOME_WORK_LIST_ORDER: testValue('OPS_HOME_WORK_LIST_ORDER'),
    ...(process.env.LOCAL_STACK_OPS_HOME_SEARCH_RESULT_CAP === 'off'
      ? {}
      : { OPS_HOME_SEARCH_RESULT_CAP: testValue('OPS_HOME_SEARCH_RESULT_CAP') }),
    OPS_HOME_NOTICE_STRIP_LIMIT: testValue('OPS_HOME_NOTICE_STRIP_LIMIT'),
    ...(process.env.LOCAL_STACK_OPS_HOME_RECENT_ACTIVITY_LIMIT === 'off'
      ? {}
      : { OPS_HOME_RECENT_ACTIVITY_LIMIT: testValue('OPS_HOME_RECENT_ACTIVITY_LIMIT') }),
    ...(process.env.LOCAL_STACK_VALUATION_PRICES === 'test' ? { OPS_VALUATION_TEST_PRICES: testValue('OPS_VALUATION_TEST_PRICES') } : {}),
    OPS_RECON_ALERT_REPEAT_SECONDS: testValue('OPS_RECON_ALERT_REPEAT_SECONDS'),
    OPS_RESTORE_ARCHIVE_URL: testValue('OPS_RESTORE_ARCHIVE_URL'),
    OPS_RESTORE_TARGET: testValue('OPS_RESTORE_TARGET'),
    BANK_URL: urlOf('bank'),
    PAY_URL: urlOf('pay'),
    ...opsOutreachEnv(),
  }),
});
