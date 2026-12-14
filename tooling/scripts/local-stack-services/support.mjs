import { startCustodyLayer } from '../local-test-state.mjs';
import { loadProfile } from '../owner-settings.mjs';

export const SUPPORT_EMPTY_CATALOGUE_DB = 'intafaced_local_test_support_empty';
export const supportCatalogueOff = (env = process.env) => env.LOCAL_STACK_SUPPORT_CATALOGUE === 'off';
export function onEmptyCatalogueDb(url) {
  const u = new URL(url);
  u.pathname = `/${SUPPORT_EMPTY_CATALOGUE_DB}`;
  return u.toString();
}

export default ({ c, secrets, dbUrl, urlOf, PORTS, CUSTOMER_ORIGIN }) => ({
  name: 'support',
  env: () => ({
    ...c('svc-support', PORTS.support),
    DATABASE_URL: supportCatalogueOff() ? onEmptyCatalogueDb(dbUrl('svc_support', secrets)) : dbUrl('svc_support', secrets),
    IDENTITY_URL: urlOf('identity'),
    BANK_URL: urlOf('bank'),
    TRADE_URL: urlOf('trade'),
    PAY_URL: urlOf('pay'),
    LEDGER_CUSTODY_LAYER: startCustodyLayer(),
    ...(process.env.LOCAL_STACK_SUPPORT_COMMENT_CAP === 'off' ? {} : { SUPPORT_COMMENT_CAP: '50' }),
    ...(process.env.LOCAL_STACK_SUPPORT_BULK_CAP === 'off' ? {} : { SUPPORT_BULK_CAP: '25' }),
    ...(process.env.LOCAL_STACK_SUPPORT_VIEW_CAP === 'off' ? {} : { SUPPORT_VIEW_PERSONAL_CAP: '20', SUPPORT_VIEW_SHARED_CAP: '20' }),
    SUPPORT_FEEDBACK_RATE_LIMIT: '5',
    SUPPORT_FEEDBACK_RATE_WINDOW_SECONDS: '3600',
    SUPPORT_FORM_CAP: '50',
    SUPPORT_FIELD_CAP: '200',
    SUPPORT_MACRO_SHORTCODE_MIN: '2',
    SUPPORT_FRAUD_GROUP: 'TEST Compliance',
    ...(process.env.LOCAL_STACK_SUPPORT_OFFICIAL_CHANNELS === 'off'
      ? {}
      : { SUPPORT_OFFICIAL_CHANNELS: loadProfile().values.SUPPORT_OFFICIAL_CHANNELS.value }),
    ...(process.env.LOCAL_STACK_SUPPORT_COMPLAINT_RESPONSE_DAYS === 'off'
      ? {}
      : { SUPPORT_COMPLAINT_RESPONSE_DAYS: loadProfile().values.SUPPORT_COMPLAINT_RESPONSE_DAYS.value }),
    ...(process.env.LOCAL_STACK_SUPPORT_MULE_POLICY === 'off'
      ? {}
      : { SUPPORT_MULE_POLICY: loadProfile().values.SUPPORT_MULE_POLICY.value }),
    SUPPORT_ALL_GROUPS_ROLES: 'lead',
    ...(/^[1-9][0-9]{0,5}$/.test(process.env.LOCAL_STACK_SUPPORT_HEARTBEAT_WINDOW ?? '')
      ? { STAFF_HEARTBEAT_WINDOW_SECONDS: process.env.LOCAL_STACK_SUPPORT_HEARTBEAT_WINDOW }
      : {}),
    SUPPORT_CUSTOMER_SEES: 'priority,type',
    ...(process.env.LOCAL_STACK_SUPPORT_ATTACHMENT_STORE === 'off' ? {} : { SUPPORT_ATTACHMENT_STORE: 'local-test-memory' }),
    ...(process.env.LOCAL_STACK_SUPPORT_MALWARE_SCANNER === 'off' ? {} : { SUPPORT_MALWARE_SCANNER: 'local-test-eicar' }),
    ...(process.env.LOCAL_STACK_SUPPORT_ATTACHMENT_LIMITS === 'test'
      ? { SUPPORT_LOCAL_TEST_ATTACHMENT_LIMITS: loadProfile().values.SUPPORT_LOCAL_TEST_ATTACHMENT_LIMITS.value }
      : {}),
    ...(/^[1-9][0-9]{0,4}$/.test(process.env.LOCAL_STACK_SUPPORT_SCAN_DELAY_MS ?? '') &&
    process.env.LOCAL_STACK_SUPPORT_MALWARE_SCANNER !== 'off'
      ? { SUPPORT_LOCAL_TEST_SCAN_DELAY_MS: process.env.LOCAL_STACK_SUPPORT_SCAN_DELAY_MS }
      : {}),
    ...(process.env.LOCAL_STACK_SUPPORT_GUEST_MAIL === 'off'
      ? {}
      : {
          NOTIFY_URL: urlOf('notify'),
          NOTIFY_SUPPORT_SERVICE_SECRET: secrets.notifySupportService,
          SUPPORT_CHAT_EMAIL: 'identity',
        }),
    SUPPORT_PUBLIC_ORIGIN: CUSTOMER_ORIGIN,
    SUPPORT_GUEST_ADDRESS_KEY: secrets.supportGuestAddress,
    SUPPORT_GUEST_LINK_TTL_MINUTES: '30',
    TEST_AGE_DOOR: 'on',
    ...(process.env.LOCAL_STACK_SUPPORT_GUEST_RATE === 'off'
      ? {}
      : { SUPPORT_GUEST_RATE_LIMIT: '3', SUPPORT_GUEST_RATE_WINDOW_SECONDS: '3600' }),
    SUPPORT_GUEST_RETENTION_DAYS: '30',
    SUPPORT_CHAT_RATE_LIMIT: '30',
    SUPPORT_CHAT_RATE_WINDOW_SECONDS: '60',
    SUPPORT_CHAT_IDENTITY_TTL_SECONDS: '300',
    SUPPORT_CHAT_PRECHAT_FIELDS: 'name,email',
  }),
});
