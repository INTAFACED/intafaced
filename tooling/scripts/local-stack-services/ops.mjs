import { loadProfile } from '../owner-settings.mjs';

function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/ops.json.`);
  return entry.value;
}

const restoreDesk = (urlOf) =>
  process.env.LOCAL_STACK_OPS_RESTORE === 'off'
    ? {}
    : {
        OPS_RESTORE_ARCHIVE_URL: testValue('OPS_RESTORE_ARCHIVE_URL'),
        OPS_RESTORE_TARGET: testValue('OPS_RESTORE_TARGET'),
        BANK_URL: urlOf('bank'),
        PAY_URL: urlOf('pay'),
      };

export default ({ c, secrets, dbUrl, urlOf, PORTS, opsOutreachEnv }) => ({
  name: 'ops',
  env: () => ({
    ...c('svc-ops', PORTS.ops),
    DATABASE_URL: dbUrl('svc_ops', secrets),
    OPS_DATABASE_POOL_MAX: '4',
    IDENTITY_URL: urlOf('identity'),
    LEDGER_URL: urlOf('ledger'),
    OPS_STAFF_HOLD_CONFIRM_ACCOUNT: 'test-held-funds',
    OPS_STAFF_HOLD_EXPIRY_MAX_HOURS: '24',
    OPS_INCIDENT_SEVERITIES: testValue('OPS_INCIDENT_SEVERITIES'),
    OPS_HOME_WORK_LIST_CAP: testValue('OPS_HOME_WORK_LIST_CAP'),
    OPS_HOME_WORK_LIST_ORDER: testValue('OPS_HOME_WORK_LIST_ORDER'),
    ...(process.env.LOCAL_STACK_OPS_HOME_SEARCH_RESULT_CAP === 'off'
      ? {}
      : { OPS_HOME_SEARCH_RESULT_CAP: testValue('OPS_HOME_SEARCH_RESULT_CAP') }),
    ...(process.env.LOCAL_STACK_OPS_HOME_NOTICE_STRIP_LIMIT === 'off'
      ? {}
      : { OPS_HOME_NOTICE_STRIP_LIMIT: testValue('OPS_HOME_NOTICE_STRIP_LIMIT') }),
    ...(process.env.LOCAL_STACK_OPS_HOME_RECENT_ACTIVITY_LIMIT === 'off'
      ? {}
      : { OPS_HOME_RECENT_ACTIVITY_LIMIT: testValue('OPS_HOME_RECENT_ACTIVITY_LIMIT') }),
    ...(process.env.LOCAL_STACK_VALUATION_PRICES === 'test' ? { OPS_VALUATION_TEST_PRICES: testValue('OPS_VALUATION_TEST_PRICES') } : {}),
    OPS_RECON_ALERT_REPEAT_SECONDS: testValue('OPS_RECON_ALERT_REPEAT_SECONDS'),
    OPS_TEST_VENUE: process.env.LOCAL_STACK_OPS_TEST_VENUE_READ === 'off' ? 'down' : 'test',
    OPS_TEST_VENUE_BUILDER_ACCOUNT: testValue('OPS_TEST_VENUE_BUILDER_ACCOUNT'),
    ...restoreDesk(urlOf),
    ...opsOutreachEnv(),
  }),
});
